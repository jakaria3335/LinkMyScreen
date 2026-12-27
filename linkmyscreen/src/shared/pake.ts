// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Password check based on the CPace design over ristretto255.
// Neither side ever sends the password, and someone listening on the network
// cannot test guesses offline: each guess needs a live try against the host.
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { bytesToHex, hexToBytes, concatBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';

const Point = ristretto255.Point;
const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const DST = 'LinkMyScreen-CPace-ristretto255-v1';

function field(b: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array([b.length >> 8, b.length & 255]), b);
}

export function normalisePassword(p: string): string {
  return p.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function begin(password: string, sid: string, id: string) {
  const g = ristretto255_hasher.hashToCurve(
    concatBytes(...[normalisePassword(password), sid, id].map((s) => field(utf8ToBytes(s)))),
    { DST },
  );
  const x = (BigInt('0x' + bytesToHex(randomBytes(64))) % (ORDER - 1n)) + 1n;
  return { x, y: g.multiply(x).toHex() };
}

export interface Keys { viewer: Uint8Array; host: Uint8Array }

export function finish(x: bigint, peerY: string, sid: string, viewerY: string, hostY: string): Keys {
  const peer = Point.fromHex(peerY);
  if (peer.equals(Point.ZERO)) throw new Error('bad point');
  const shared = peer.multiply(x).toBytes();
  const out = sha512(concatBytes(...[utf8ToBytes(DST), utf8ToBytes(sid), shared, hexToBytes(viewerY), hexToBytes(hostY)].map(field)));
  return { viewer: out.slice(0, 32), host: out.slice(32, 64) };
}

export interface Envelope { t: 's'; p: string; m: string }

/** Signs outgoing messages and checks incoming ones, in order, so none can be changed, dropped or replayed. */
export class Channel {
  private out = 0;
  private in = 0;
  constructor(private sendKey: Uint8Array | null, private receiveKey: Uint8Array | null) {}
  private mac(key: Uint8Array, n: number, p: string) {
    return bytesToHex(hmac(sha512, key, utf8ToBytes(n + '|' + p)).slice(0, 32));
  }
  seal(value: unknown): Envelope {
    const p = JSON.stringify(value);
    return { t: 's', p, m: this.sendKey ? this.mac(this.sendKey, this.out++, p) : '' };
  }
  open(e: Envelope): any {
    if (typeof e?.p !== 'string' || typeof e?.m !== 'string') throw new Error('bad message');
    if (this.receiveKey) {
      const want = this.mac(this.receiveKey, this.in++, e.p);
      let diff = want.length ^ e.m.length;
      for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (e.m.charCodeAt(i) || 0);
      if (diff) throw new Error('bad signature');
    }
    return JSON.parse(e.p);
  }
}
