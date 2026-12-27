// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Saved computers: connecting again without a password.
// Each side has a long-term signing key. The connecting computer's key is handed over once, inside a
// password-protected session, when the other person ticks "Remember". Later both sides sign a fresh
// key exchange, so the meeting point can neither pretend to be one of them nor read the signals.
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Keys } from './pake';

const DST = 'LinkMyScreen-trusted-v1';
const field = (b: Uint8Array) => concatBytes(new Uint8Array([b.length >> 8, b.length & 255]), b);

export interface Identity { secret: string; public: string }
export const isKey = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
export const isSignature = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{128}$/.test(v);

export function newIdentity(): Identity {
  const k = ed25519.keygen();
  return { secret: bytesToHex(k.secretKey), public: bytesToHex(k.publicKey) };
}
export function identityFrom(secret: unknown): Identity | null {
  if (!isKey(secret)) return null;
  try { return { secret, public: bytesToHex(ed25519.getPublicKey(hexToBytes(secret))) }; } catch { return null; }
}

/** Everything both sides agreed on, hashed: who is talking to whom, in which attempt, with which fresh keys. */
export function transcript(id: string, sid: string, device: string, host: string, viewerE: string, hostE: string): Uint8Array {
  return sha512(concatBytes(...[DST, id, sid, device, host, viewerE, hostE].map((s) => field(utf8ToBytes(s)))));
}
export function sign(secret: string, t: Uint8Array, role: 'host' | 'viewer'): string {
  return bytesToHex(ed25519.sign(concatBytes(utf8ToBytes(role), t), hexToBytes(secret)));
}
export function verify(key: string, t: Uint8Array, role: 'host' | 'viewer', sig: unknown): boolean {
  if (!isKey(key) || !isSignature(sig)) return false;
  try { return ed25519.verify(hexToBytes(sig), concatBytes(utf8ToBytes(role), t), hexToBytes(key)); } catch { return false; }
}
export function ephemeral() {
  const k = x25519.keygen();
  return { secret: k.secretKey, e: bytesToHex(k.publicKey) };
}
export function sessionKeys(secret: Uint8Array, peerE: string, t: Uint8Array): Keys {
  if (!isKey(peerE)) throw new Error('bad key');
  const shared = x25519.getSharedSecret(secret, hexToBytes(peerE));
  if (shared.every((b) => b === 0)) throw new Error('bad key');
  const out = sha512(concatBytes(field(utf8ToBytes(DST)), field(t), field(shared)));
  return { viewer: out.slice(0, 32), host: out.slice(32, 64) };
}
