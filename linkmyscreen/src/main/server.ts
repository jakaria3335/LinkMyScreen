// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type { Link } from './relay';
import { begin, finish, Channel } from '../shared/pake';
import { ephemeral, isKey, sessionKeys, sign, transcript, verify, type Identity } from '../shared/trust';
import type { ErrorCode } from '../shared/protocol';
import { Limiter } from './limiter';

export interface Incoming { name: string; address: string; passwordOk: boolean; remote: boolean; canRemember?: boolean }
/** A computer allowed to connect without a password or Accept. */
export interface Trusted { key: string; name: string; control: boolean; files: boolean }
export interface HostDeps {
  webRoot: string;
  id(): string;
  password(): string;
  limiter: Limiter;
  ask(req: Incoming): void;
  /** This computer's own signing key. */
  identity(): Identity;
  /** The saved computer with this key, if any. */
  trusted(key: string): Trusted | null;
  /** A saved computer proved who it is: start without asking. */
  auto(req: Incoming, device: Trusted): void;
  /** The person ticked Remember when accepting. */
  remember(key: string, name: string): void;
  askCancelled(): void;
  start(control: boolean, remote: boolean): void;
  signal(data: unknown): void;
  ended(): void;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml',
};
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src blob: mediastream:; connect-src 'self' ws:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
};

/** Only answer when opened by IP address or localhost, so another website cannot point its own name at this computer. */
export function hostAllowed(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return name === 'localhost' || net.isIP(name) !== 0;
}

type Stage = 'hello' | 'auth' | 'confirm' | 'tauth' | 'tconfirm' | 'pending' | 'active' | 'closed';

class Peer {
  stage: Stage = 'hello';
  private channel = new Channel(null, null);
  private sid = randomBytes(16).toString('hex');
  private password = '';
  private name = 'Unknown computer';
  /** The connecting computer's signing key: offered inside the password session, or proved in a saved-computer session. */
  private device = '';
  private trust: { t: Uint8Array; secret: Uint8Array; viewerE: string; entry: Trusted } | null = null;
  private timer: NodeJS.Timeout;
  constructor(private link: Link, readonly address: string, readonly remote: boolean, private hub: Hub) {
    this.timer = setTimeout(() => this.fail('timeout'), 20_000);
    link.onmessage = (text) => {
      try { this.receive(JSON.parse(text)); } catch { this.badMessage(); }
    };
    link.onclose = () => this.close();
  }
  private badMessage() {
    // A bad signature on the first signed message means the password was wrong.
    if (this.stage === 'confirm') { this.hub.deps.limiter.fail(); this.fail('wrong-password'); }
    else this.fail('protocol');
  }
  private raw(m: unknown) { this.link.send(JSON.stringify(m)); }
  send(m: unknown) { this.raw(this.channel.seal(m)); }
  fail(code: ErrorCode) {
    if (this.stage === 'closed') return;
    this.raw({ t: 'error', code });
    this.link.close();
    this.close();
  }
  private close() {
    if (this.stage === 'closed') return;
    const was = this.stage;
    this.stage = 'closed';
    clearTimeout(this.timer);
    this.hub.left(this, was);
  }
  private receive(m: any) {
    const { deps } = this.hub;
    if (this.stage === 'hello') {
      if (m.t !== 'hello') return this.fail('protocol');
      // Wrong passwords lock password sign-in only. A saved key cannot be guessed, so a stranger must not be able to lock its owner out.
      if (m.mode !== 'trusted' && deps.limiter.locked()) return this.fail('locked');
      if (String(m.id).replace(/\D/g, '') !== deps.id()) return this.fail('wrong-id');
      if (this.hub.busy()) return this.fail('busy');
      this.name = String(m.name ?? '').replace(/[^\p{L}\p{N} .,'()_-]/gu, '').slice(0, 60) || this.name;
      if (m.mode === 'trusted') {
        if (!isKey(m.device) || !isKey(m.e)) return this.fail('protocol');
        const entry = deps.trusted(m.device);
        if (!entry) return this.fail('not-trusted');
        const mine = ephemeral(), me = deps.identity();
        const t = transcript(deps.id(), this.sid, m.device, me.public, m.e, mine.e);
        this.device = m.device;
        this.trust = { t, secret: mine.secret, viewerE: m.e, entry };
        this.stage = 'tauth';
        return this.raw({ t: 'tchallenge', sid: this.sid, e: mine.e, host: me.public, sig: sign(me.secret, t, 'host') });
      }
      if (m.mode === 'ask') {
        // Over the internet the password is what keeps the meeting point out of the conversation, so it is required.
        if (this.remote) return this.fail('need-password');
        return this.pend(false);
      }
      this.password = deps.password();
      this.stage = 'auth';
      this.raw({ t: 'challenge', sid: this.sid });
    } else if (this.stage === 'auth') {
      if (m.t !== 'auth' || typeof m.y !== 'string') return this.fail('protocol');
      const mine = begin(this.password, this.sid, deps.id());
      const keys = finish(mine.x, m.y, this.sid, m.y, mine.y);
      this.channel = new Channel(keys.host, keys.viewer);
      this.stage = 'confirm';
      this.raw({ t: 'auth', y: mine.y });
    } else if (this.stage === 'tauth' && this.trust) {
      if (m.t !== 'tauth' || !verify(this.device, this.trust.t, 'viewer', m.sig)) return this.fail('protocol');
      const keys = sessionKeys(this.trust.secret, this.trust.viewerE, this.trust.t);
      this.channel = new Channel(keys.host, keys.viewer);
      this.stage = 'tconfirm';
    } else if (this.stage === 'tconfirm' && this.trust) {
      if (this.channel.open(m).t !== 'confirm') return this.fail('protocol');
      if (!this.hub.claim(this)) return this.fail('busy');
      this.stage = 'pending';
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.fail('timeout'), 60_000);
      this.send({ t: 'waiting' });
      deps.auto({ name: this.name, address: this.address, passwordOk: true, remote: this.remote }, this.trust.entry);
    } else if (this.stage === 'confirm') {
      // Checked before the signature, so parallel guesses cannot slip past the limit.
      if (deps.limiter.locked()) return this.fail('locked');
      const c = this.channel.open(m);
      if (c.t !== 'confirm') return this.fail('protocol');
      deps.limiter.success();
      if (isKey(c.device)) this.device = c.device;
      this.pend(true);
    } else if (this.stage === 'active') {
      deps.signal(this.channel.open(m));
    } else this.fail('protocol');
  }
  private pend(passwordOk: boolean) {
    if (!this.hub.claim(this)) return this.fail('busy');
    this.stage = 'pending';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail('timeout'), 60_000);
    this.send({ t: 'waiting' });
    this.hub.deps.ask({ name: this.name, address: this.address, passwordOk, remote: this.remote, canRemember: passwordOk && !!this.device });
  }
  answer(accept: boolean, control: boolean, ice: unknown[], remember = false) {
    if (this.stage !== 'pending') return;
    if (!accept) return this.fail('declined');
    clearTimeout(this.timer);
    this.stage = 'active';
    this.send({ t: 'accepted', control, ice });
    // Only after a password session, so the key that is saved is the one the right person sent.
    if (remember && this.device && !this.trust && this.channelIsSecret()) {
      this.hub.deps.remember(this.device, this.name);
      this.send({ t: 'trusted', host: this.hub.deps.identity().public });
    }
    this.hub.deps.start(control, this.remote);
  }
  private channelIsSecret() { return this.password !== ''; }
  /** The saved computer behind this session, if it came in without a password. */
  deviceKey() { return this.device; }
}

export class Hub {
  private current: Peer | null = null;
  private declined = new Map<string, number>();
  private open = 0;
  private server: http.Server;
  constructor(readonly deps: HostDeps) {
    this.server = http.createServer((req, res) => void this.file(req, res));
    const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    this.server.on('upgrade', (req, socket, head) => {
      const address = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
      const sameOrigin = req.headers.origin === `http://${req.headers.host}`;
      const resting = (this.declined.get(address) ?? 0) > Date.now();
      if ((req.url ?? '').split('?')[0] !== '/ws' || !hostAllowed(req.headers.host) || !sameOrigin || this.open >= 8 || resting) {
        socket.end(`HTTP/1.1 ${resting ? '429 Too Many Requests' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => this.attach(wrap(ws), address, false));
    });
  }
  async listen(port: number, host = '0.0.0.0'): Promise<number> {
    await new Promise<void>((ok, no) => { this.server.once('error', no); this.server.listen(port, host, () => { this.server.off('error', no); ok(); }); });
    return (this.server.address() as net.AddressInfo).port;
  }
  close() { this.end(); this.server.close(); this.server.closeAllConnections(); }
  /** A new viewer, from this network or through the meeting point. */
  attach(link: Link, address: string, remote: boolean) {
    const resting = (this.declined.get(address) ?? 0) > Date.now();
    if (this.open >= 8 || resting) {
      link.send(JSON.stringify({ t: 'error', code: resting ? 'protocol' : 'busy' }));
      link.close();
      return;
    }
    this.open++;
    new Peer(link, address, remote, this);
  }
  /** Whether the person asking now came over the internet. */
  remote() { return !!this.current?.remote; }
  busy() { return this.current !== null; }
  claim(p: Peer) { if (this.current) return false; this.current = p; return true; }
  answer(accept: boolean, control: boolean, ice: unknown[] = [], remember = false) {
    if (!accept && this.current) this.declined.set(this.current.address, Date.now() + 10_000);
    this.current?.answer(accept, control, ice, remember);
  }
  /** The signing key of the computer connected now. */
  deviceKey() { return this.current?.deviceKey() ?? ''; }
  signal(data: unknown) { if (this.current?.stage === 'active') this.current.send(data); }
  end(code: ErrorCode = 'ended') { this.current?.fail(code); }
  left(p: Peer, was: Stage) {
    this.open--;
    if (this.current !== p) return;
    this.current = null;
    if (was === 'pending') this.deps.askCancelled(); else this.deps.ended();
  }
  private async file(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!hostAllowed(req.headers.host) || req.method !== 'GET') { res.writeHead(403, HEADERS).end(); return; }
    const name = (req.url ?? '/').split('?')[0].slice(1) || 'index.html';
    // Flat folder and a strict name pattern: no way to reach any other file on this computer.
    if (!/^[a-z0-9-]+\.(html|js|css|woff2|svg)$/.test(name)) { res.writeHead(404, HEADERS).end('Not found'); return; }
    try {
      const body = await readFile(path.join(this.deps.webRoot, name));
      res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(name)] }).end(body);
    } catch { res.writeHead(404, HEADERS).end('Not found'); }
  }
}

function wrap(ws: WebSocket): Link {
  const link: Link = {
    send: (text) => { if (ws.readyState === WebSocket.OPEN) ws.send(text); },
    close: () => ws.close(),
    onmessage: null,
    onclose: null,
  };
  let done = false;
  const gone = () => { if (!done) { done = true; link.onclose?.(); } };
  ws.on('message', (raw) => link.onmessage?.(raw.toString()));
  ws.on('close', gone);
  ws.on('error', gone);
  return link;
}
