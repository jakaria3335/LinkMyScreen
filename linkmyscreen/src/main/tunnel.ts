// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The way around networks that block a direct link: both apps carry the picture through their own meeting point.
// WebRTC talks to a small door on this computer (UDP). Whatever comes in there goes through a WebSocket to the
// other app, which hands it to its own WebRTC. Everything inside is already encrypted between the two computers.
import dgram from 'node:dgram';
import { WebSocket } from 'ws';

const FLUSH_MS = 5;          // packets that come close together travel as one message
const MAX_BATCH = 48 * 1024;
const SILENT_MS = 5000;
const MAX_WAITING = 512 * 1024; // more than this is stuck on the way out: drop, so WebRTC notices and slows down

/** Several packets in one message: each has its length (2 bytes) in front. */
export function pack(list: Buffer[]): Buffer {
  const out = Buffer.allocUnsafe(list.reduce((n, b) => n + 2 + b.length, 0));
  let at = 0;
  for (const b of list) { out.writeUInt16BE(b.length, at); b.copy(out, at + 2); at += 2 + b.length; }
  return out;
}
export function unpack(m: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (let at = 0; at + 2 <= m.length;) {
    const n = m.readUInt16BE(at);
    if (!n || at + 2 + n > m.length) break;
    out.push(m.subarray(at + 2, at + 2 + n)); at += 2 + n;
  }
  return out;
}

/** The address this computer uses to go out. Nothing is sent to find it. */
function ownAddress(): Promise<string> {
  return new Promise((done) => {
    const s = dgram.createSocket('udp4');
    const finish = (a: string) => { try { s.close(); } catch { /* closed */ } done(a); };
    s.on('error', () => finish('127.0.0.1'));
    s.connect(53, '192.0.2.1', () => finish(s.address().address));
  });
}

export interface Door { ip: string; port: number }

export class Tunnel {
  stats = { sent: 0, received: 0, bytesSent: 0, bytesReceived: 0, dropped: 0, repairs: 0 };
  private udp: dgram.Socket | null = null;
  private ws: WebSocket | null = null;
  private rtc = 0; // WebRTC's own port on this computer
  private seen = 0;
  private batch: Buffer[] = [];
  private size = 0;
  private timer: NodeJS.Timeout | null = null;
  private watch: NodeJS.Timeout | null = null;
  private heard = 0;
  private ip = '';
  private dialing = false;
  private frozen: WebSocket | null = null;
  /** For tests: act like a server this many milliseconds away. */
  static far = 0;
  private closed = false;
  constructor(private url: string, private id: string, private token: string, private end: 'host' | 'viewer', private log: (line: string) => void = () => {}) {}

  /** Opens both ends. Resolves with the door WebRTC should knock on. */
  async open(): Promise<Door> {
    await this.dial(4).catch((e) => { this.close(); throw e; });
    const ip = await ownAddress(), udp = dgram.createSocket('udp4');
    if (this.closed) { udp.close(); throw new Error('closed'); }
    this.udp = udp; this.ip = ip;
    udp.on('error', () => {});
    udp.on('message', (b, from) => {
      // Only this computer may use the door. One WebRTC port at a time; a new one takes over when the old one is quiet.
      if (from.address !== ip) return;
      const now = Date.now();
      if (from.port !== this.rtc) { if (this.rtc && now - this.seen < 3000) return; this.rtc = from.port; this.log(`tunnel in use${this.stats.sent ? ', new port' : ''}`); }
      this.seen = now;
      this.out(b);
    });
    await new Promise<void>((ok, no) => { udp.once('error', no); udp.bind(0, ip, () => { udp.off('error', no); ok(); }); });
    // WebRTC on both sides talks all the time, so silence means the connection is dead even if it still looks open.
    this.watch = setInterval(() => { const now = Date.now(); if (now - this.seen < 2000 && now - this.heard > SILENT_MS) void this.again('silent'); }, 1000);
    return { ip, port: udp.address().port };
  }
  /** The connection broke: make a new one before WebRTC gives up. */
  private async again(why: string) {
    if (this.closed || this.dialing) return;
    this.stats.repairs++; this.log(`tunnel ${why}, connecting again`);
    await this.dial(12).catch((e) => { this.log(`tunnel lost: ${e?.message}`); this.close(); });
  }
  private async dial(tries: number) {
    this.dialing = true;
    try {
      for (let n = 1; ; n++) {
        try { await this.connect(); return; } catch (e) {
          if (this.closed || n >= tries) throw e;
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    } finally { this.dialing = false; }
  }
  private connect(): Promise<void> {
    const target = new URL('/tunnel', this.url);
    target.protocol = target.protocol === 'http:' ? 'ws:' : 'wss:';
    target.searchParams.set('id', this.id);
    return new Promise((ok, no) => {
      const ws = new WebSocket(target, { headers: { 'X-Tunnel': this.token, 'X-End': this.end }, maxPayload: 128 * 1024, handshakeTimeout: 4000, perMessageDeflate: false });
      ws.once('error', no);
      ws.once('open', () => {
        ws.off('error', no); ws.on('error', () => {});
        if (this.closed) { ws.terminate(); return no(new Error('closed')); }
        const old = this.ws; this.ws = ws; this.heard = Date.now(); old?.terminate();
        ws.on('close', () => { if (this.ws === ws) void this.again('closed'); });
        ws.on('message', (data, binary) => {
          if (!binary || this.closed || this.ws !== ws || this.frozen === ws) return;
          this.heard = Date.now(); this.stats.received++; this.stats.bytesReceived += (data as Buffer).length;
          const hand = () => { if (!this.closed) for (const p of unpack(data as Buffer)) if (this.rtc) this.udp?.send(p, this.rtc, this.ip); };
          if (Tunnel.far) setTimeout(hand, Tunnel.far); else hand();
        });
        ok();
      });
    });
  }
  /** For tests: the connection still looks open, but nothing passes any more. */
  freeze() { this.frozen = this.ws; }
  private out(b: Buffer) {
    if (this.ws?.readyState !== WebSocket.OPEN || this.ws === this.frozen) return;
    if (this.ws.bufferedAmount > MAX_WAITING) { this.stats.dropped++; return; }
    this.batch.push(b); this.size += b.length + 2;
    if (this.size > MAX_BATCH) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }
  private flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.batch.length) return;
    const m = pack(this.batch); this.batch = []; this.size = 0;
    this.stats.sent++; this.stats.bytesSent += m.length;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(m);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.watch) clearInterval(this.watch);
    try { this.udp?.close(); } catch { /* closed */ }
    this.ws?.close(); const ws = this.ws; setTimeout(() => ws?.terminate(), 1000).unref?.();
  }
}
