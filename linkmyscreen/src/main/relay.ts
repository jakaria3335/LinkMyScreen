// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Keeps this computer reachable through the online meeting point, so people can connect from anywhere.
import { WebSocket } from 'ws';

/** A connection to one viewer. Used the same way for viewers on the same Wi-Fi and over the internet. */
export interface Link {
  send(text: string): void;
  close(): void;
  onmessage: ((text: string) => void) | null;
  onclose: (() => void) | null;
}

export type RelayState = 'off' | 'connecting' | 'online' | 'offline';
export interface RelayEvents {
  open(link: Link, address: string): void;
  state(s: RelayState): void;
  /** The meeting point already knows this ID with a different key. Pick a new ID. */
  taken(): void;
}
const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }];

class RelayLink implements Link {
  onmessage: ((text: string) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(readonly n: string, private relay: Relay) {}
  send(text: string) { if (!this.closed) this.relay.raw({ t: 'm', n: this.n, d: text }); }
  close() { if (this.closed) return; this.relay.raw({ t: 'x', n: this.n }); this.gone(); }
  gone() { if (this.closed) return; this.closed = true; this.relay.forget(this.n); this.onclose?.(); }
}

export class Relay {
  state: RelayState = 'off';
  private ws: WebSocket | null = null;
  private links = new Map<string, RelayLink>();
  private retry = 1000;
  private timer: NodeJS.Timeout | null = null;
  private ping: NodeJS.Timeout | null = null;
  private turnWaiting: ((ice: unknown[]) => void)[] = [];
  private stopped = true;
  constructor(private url: string, private id: () => string, private key: () => string, private on: RelayEvents) {}

  start() { if (!this.stopped) return; this.stopped = false; this.connect(); }
  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.drop();
    this.set('off');
  }
  /** Reconnect now, for example after the ID changed. */
  restart() { this.stop(); this.start(); }

  private set(s: RelayState) { if (this.state !== s) { this.state = s; this.on.state(s); } }
  raw(m: unknown) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  forget(n: string) { this.links.delete(n); }

  private drop() {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    const ws = this.ws;
    this.ws = null;
    ws?.removeAllListeners();
    ws?.on('error', () => {});
    ws?.terminate();
    for (const l of [...this.links.values()]) l.gone();
    for (const w of this.turnWaiting.splice(0)) w(STUN);
  }
  private later() {
    this.drop();
    if (this.stopped) return;
    this.set('offline');
    this.timer = setTimeout(() => this.connect(), this.retry);
    this.retry = Math.min(this.retry * 2, 30_000);
  }
  private connect() {
    if (this.stopped) return;
    this.set(this.state === 'offline' ? 'offline' : 'connecting');
    const target = new URL('/host', this.url);
    target.protocol = target.protocol === 'http:' ? 'ws:' : 'wss:';
    target.searchParams.set('id', this.id());
    const ws = new WebSocket(target, { maxPayload: 512 * 1024, handshakeTimeout: 15_000 });
    this.ws = ws;
    let alive = true;
    ws.on('open', () => {
      ws.send(JSON.stringify({ t: 'register', key: this.key() }));
      // A small ping keeps the connection from being closed by routers when nothing happens.
      this.ping = setInterval(() => {
        if (!alive) return this.later();
        alive = false;
        ws.send('ping');
      }, 25_000);
    });
    ws.on('message', (raw, binary) => {
      if (binary) return;
      const text = raw.toString();
      if (text === 'pong') { alive = true; return; }
      let m: any;
      try { m = JSON.parse(text); } catch { return; }
      alive = true;
      if (m.t === 'ready') { this.retry = 1000; this.set('online'); }
      else if (m.t === 'error' && m.code === 'taken') { this.stopped = true; this.drop(); this.set('offline'); this.on.taken(); }
      else if (m.t === 'o' && typeof m.n === 'string' && !this.links.has(m.n)) {
        const link = new RelayLink(m.n, this);
        this.links.set(m.n, link);
        const country = /^[A-Z]{2}$/.test(m.c) ? m.c : '';
        const ip = String(m.a ?? '').replace(/[^0-9a-fA-F:.]/g, '').slice(0, 45);
        this.on.open(link, [ip || 'unknown address', country].filter(Boolean).join(', '));
      } else if (m.t === 'm' && typeof m.d === 'string') this.links.get(m.n)?.onmessage?.(m.d);
      else if (m.t === 'x') this.links.get(m.n)?.gone();
      else if (m.t === 'turn' && Array.isArray(m.ice)) for (const w of this.turnWaiting.splice(0)) w(m.ice);
    });
    ws.on('close', () => { if (this.ws === ws) this.later(); });
    ws.on('error', () => { if (this.ws === ws) this.later(); });
  }

  /** Addresses that help the two computers find a way to each other. Always answers, within 5 seconds. */
  iceServers(): Promise<unknown[]> {
    if (this.state !== 'online') return Promise.resolve(STUN);
    return new Promise((done) => {
      let finished = false;
      const finish = (ice: unknown[]) => { if (!finished) { finished = true; done(ice); } };
      this.turnWaiting.push(finish);
      setTimeout(() => finish(STUN), 5000);
      this.raw({ t: 'turn' });
    });
  }
}
