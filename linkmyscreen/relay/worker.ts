// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// LinkMyScreen meeting point on Cloudflare.
// It serves the Chrome page and passes messages between a viewer and the app on the other computer.
// It never sees the password, the screen, the mouse or the files: sign-in messages are signed with keys
// only the two computers know, and the picture goes straight between them. When a network blocks that, the same
// encrypted picture passes through /tunnel here (or through a TURN service).
import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  ASSETS: Fetcher;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  /** Or any other TURN service: its addresses (separated by commas or spaces), user name and password. */
  TURN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_PASSWORD?: string;
}

const MAX_MESSAGE = 256 * 1024;
const MAX_VIEWERS = 8;
const MAX_TUNNEL_MESSAGE = 128 * 1024;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/host' || url.pathname === '/ws' || url.pathname === '/tunnel') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      const id = url.searchParams.get('id') ?? '';
      if (!/^\d{9}$/.test(id)) return new Response('Bad ID', { status: 400 });
      // Viewers must come from this site's own page, so other websites cannot use it.
      if (url.pathname === '/ws' && req.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

/** tun: the secret both computers show to open the tunnel of the session going on now. */
interface Tag { role: 'pending' | 'host' | 'viewer' | 'tunnel'; end?: string; n?: string; tun?: string }

async function sha256(text: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One room per computer ID. */
export class Room extends DurableObject<Env> {
  private joins: number[] = [];
  private turns: number[] = [];
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  private tag(ws: WebSocket): Tag { return (ws.deserializeAttachment() as Tag) ?? { role: 'pending' }; }
  private host() { return this.ctx.getWebSockets('host').find((ws) => this.tag(ws).role === 'host') ?? null; }
  private viewer(n: string) { return this.ctx.getWebSockets('v:' + n)[0] ?? null; }
  private static shut(ws: WebSocket, code = 1000, why = '') { try { ws.close(code, why); } catch { /* already closed */ } }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const [client, server] = Object.values(new WebSocketPair());
    if (url.pathname === '/host') {
      this.ctx.acceptWebSocket(server, ['host']);
      server.serializeAttachment({ role: 'pending' } satisfies Tag);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/tunnel') {
      const host = this.host(), want = host && this.tag(host).tun, end = req.headers.get('X-End') ?? '';
      if (!want || req.headers.get('X-Tunnel') !== want || (end !== 'host' && end !== 'viewer')) return new Response('Forbidden', { status: 403 });
      // One of each. A new one takes the place of a broken one.
      for (const old of this.ctx.getWebSockets('tunnel')) if (this.tag(old).end === end) Room.shut(old, 1000, 'replaced');
      this.ctx.acceptWebSocket(server, ['tunnel']);
      server.serializeAttachment({ role: 'tunnel', end } satisfies Tag);
      return new Response(null, { status: 101, webSocket: client });
    }
    const now = Date.now();
    this.joins = this.joins.filter((t) => t > now - 60_000);
    const refuse = (code: string) => {
      this.ctx.acceptWebSocket(server, ['refused']);
      server.send(JSON.stringify({ t: 'error', code }));
      Room.shut(server);
      return new Response(null, { status: 101, webSocket: client });
    };
    const host = this.host();
    if (!host) return refuse('offline');
    if (this.ctx.getWebSockets('viewer').length >= MAX_VIEWERS || this.joins.length >= 30) return refuse('busy');
    this.joins.push(now);
    const n = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    this.ctx.acceptWebSocket(server, ['viewer', 'v:' + n]);
    server.serializeAttachment({ role: 'viewer', n } satisfies Tag);
    const cf = (req as Request & { cf?: { country?: string } }).cf;
    host.send(JSON.stringify({ t: 'o', n, a: req.headers.get('CF-Connecting-IP') ?? '', c: cf?.country ?? '' }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const me = this.tag(ws);
    if (me.role === 'tunnel') {
      if (typeof message === 'string' || message.byteLength > MAX_TUNNEL_MESSAGE) return Room.shut(ws, 1009, 'too big');
      for (const other of this.ctx.getWebSockets('tunnel')) if (this.tag(other).end !== me.end) try { other.send(message); } catch { /* closing */ }
      return;
    }
    if (typeof message !== 'string' || message.length > MAX_MESSAGE) return Room.shut(ws, 1009, 'too big');
    if (me.role === 'viewer') {
      const host = this.host();
      if (!host) return Room.shut(ws);
      host.send(JSON.stringify({ t: 'm', n: me.n, d: message }));
      return;
    }
    let m: any;
    try { m = JSON.parse(message); } catch { return Room.shut(ws, 1008, 'bad message'); }
    if (me.role === 'pending') {
      if (m.t !== 'register' || typeof m.key !== 'string' || !/^[0-9a-f]{64}$/.test(m.key)) return Room.shut(ws, 1008, 'bad message');
      const hash = await sha256(m.key);
      const stored = await this.ctx.storage.get<string>('key');
      if (stored && stored !== hash) {
        ws.send(JSON.stringify({ t: 'error', code: 'taken' }));
        return Room.shut(ws, 1008, 'taken');
      }
      if (!stored) await this.ctx.storage.put('key', hash);
      // A new connection from the same computer replaces the old one, and its viewers.
      for (const old of this.ctx.getWebSockets('host')) if (old !== ws && this.tag(old).role === 'host') Room.shut(old, 1000, 'replaced');
      for (const v of this.ctx.getWebSockets('viewer')) Room.shut(v);
      ws.serializeAttachment({ role: 'host' } satisfies Tag);
      ws.send(JSON.stringify({ t: 'ready' }));
      return;
    }
    // From the computer's app.
    if (m.t === 'm' && typeof m.n === 'string' && typeof m.d === 'string') this.viewer(m.n)?.send(m.d);
    else if (m.t === 'x' && typeof m.n === 'string') { const v = this.viewer(m.n); if (v) Room.shut(v); }
    else if (m.t === 'tun') {
      // A new session's tunnel, or none: the old one always closes.
      this.shutTunnels();
      ws.serializeAttachment({ role: 'host', ...(typeof m.k === 'string' && /^[0-9a-f]{32}$/.test(m.k) ? { tun: m.k } : {}) } satisfies Tag);
    } else if (m.t === 'turn') ws.send(JSON.stringify({ t: 'turn', ice: await this.iceServers() }));
  }

  async webSocketClose(ws: WebSocket) { this.gone(ws); }
  async webSocketError(ws: WebSocket) { this.gone(ws); }
  private shutTunnels() { for (const t of this.ctx.getWebSockets('tunnel')) Room.shut(t); }
  private gone(ws: WebSocket) {
    const me = this.tag(ws);
    Room.shut(ws);
    if (me.role === 'viewer') this.host()?.send(JSON.stringify({ t: 'x', n: me.n }));
    else if (me.role === 'host' && !this.host()) { this.shutTunnels(); for (const v of this.ctx.getWebSockets('viewer')) Room.shut(v); }
  }

  /** STUN is free. TURN (for networks that block direct links) is only used when the account has set it up. */
  private async iceServers(): Promise<unknown[]> {
    const stun = [{ urls: 'stun:stun.cloudflare.com:3478' }];
    const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: token, TURN_URLS, TURN_USERNAME, TURN_PASSWORD } = this.env;
    // Pasted by hand, so forgive spaces and a missing "turn:". No "turn:" address means it is not set up.
    const urls = (TURN_URLS ?? '').split(/[\s,]+/).filter(Boolean).map((u) => (/^turns?:/.test(u) ? u : `turn:${u}`)).slice(0, 6);
    if (urls.length && TURN_USERNAME && TURN_PASSWORD) return [...stun, { urls, username: TURN_USERNAME.trim(), credential: TURN_PASSWORD.trim() }];
    const now = Date.now();
    this.turns = this.turns.filter((t) => t > now - 3_600_000);
    if (!id || !token || this.turns.length >= 60) return stun;
    this.turns.push(now);
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 6 * 3600 }),
      });
      if (!r.ok) return stun;
      const j: any = await r.json();
      const list: any[] = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
      // Browsers block port 53, so those addresses only slow things down.
      const clean = list.map((s) => ({ ...s, urls: ([] as string[]).concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) })).filter((s) => s.urls.length);
      return clean.length ? clean : stun;
    } catch { return stun; }
  }
}
