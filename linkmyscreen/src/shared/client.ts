// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Viewer side of sign-in. Used by the Chrome page and by the tests.
import { begin, finish, Channel } from './pake';
import { ephemeral, isKey, sessionKeys, sign, transcript, verify, type Identity } from './trust';
import type { ErrorCode } from './protocol';

export interface ClientEvents {
  waiting(): void;
  accepted(control: boolean, ice: RTCIceServer[]): void;
  signal(data: any): void;
  closed(code: ErrorCode): void;
  /** The other computer agreed to let this one in without a password next time. */
  trusted?(hostKey: string): void;
}
/** This computer's signing key, and the other computer's key if it is saved. */
export interface Trust { device: Identity; hostKey?: string }

export function connect(ws: WebSocket, id: string, password: string, name: string, on: ClientEvents, trust?: Trust) {
  id = id.replace(/\D/g, '');
  let channel = new Channel(null, null);
  const saved = !password && !!trust?.hostKey && isKey(trust.hostKey);
  // With a password or a saved key, nothing is trusted until the host has proved it too.
  let ready = !password && !saved;
  const eph = saved ? ephemeral() : null;
  let sid = '', mine: ReturnType<typeof begin> | null = null, done = false;
  const raw = (m: unknown) => ws.send(JSON.stringify(m));
  const finishUp = (code: ErrorCode) => { if (done) return; done = true; on.closed(code); ws.close(); };
  ws.onopen = () => raw(saved ? { t: 'hello', v: 1, id, mode: 'trusted', name, device: trust!.device.public, e: eph!.e } : { t: 'hello', v: 1, id, mode: password ? 'password' : 'ask', name });
  ws.onclose = () => finishUp('ended');
  ws.onerror = () => finishUp('protocol');
  ws.onmessage = (e) => {
    try {
      const m = JSON.parse(String(e.data));
      if (m.t === 'error') return finishUp(m.code);
      if (password && m.t === 'challenge' && !mine) {
        sid = String(m.sid);
        mine = begin(password, sid, id);
        return raw({ t: 'auth', y: mine.y });
      }
      if (password && m.t === 'auth' && mine && !ready) {
        const keys = finish(mine.x, m.y, sid, mine.y, m.y);
        channel = new Channel(keys.viewer, keys.host);
        ready = true;
        // The signing key travels inside the password session, so the other side knows it came from whoever knew the password.
        return raw(channel.seal(trust ? { t: 'confirm', device: trust.device.public } : { t: 'confirm' }));
      }
      if (saved && m.t === 'tchallenge' && !ready) {
        // The other computer must be the one saved before: its key is pinned, and it signs this exact exchange.
        if (m.host !== trust!.hostKey || !isKey(m.e) || typeof m.sid !== 'string') return finishUp('protocol');
        const t = transcript(id, m.sid, trust!.device.public, m.host, eph!.e, m.e);
        if (!verify(m.host, t, 'host', m.sig)) return finishUp('protocol');
        const keys = sessionKeys(eph!.secret, m.e, t);
        channel = new Channel(keys.viewer, keys.host);
        ready = true;
        raw({ t: 'tauth', sig: sign(trust!.device.secret, t, 'viewer') });
        return raw(channel.seal({ t: 'confirm' }));
      }
      if (m.t !== 's' || !ready) return finishUp('protocol');
      const p = channel.open(m);
      if (p.t === 'waiting') on.waiting();
      else if (p.t === 'accepted') on.accepted(!!p.control, Array.isArray(p.ice) ? p.ice : []);
      else if (p.t === 'trusted') { if (password && isKey(p.host)) on.trusted?.(p.host); }
      else on.signal(p);
    } catch { finishUp('protocol'); }
  };
  return { send: (data: unknown) => { if (!done) raw(channel.seal(data)); }, close: (code: ErrorCode = 'ended') => finishUp(code) };
}
