// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process';
import type { InputEvent } from '../shared/protocol';

// Physical key positions (KeyboardEvent.code) to macOS key codes.
const LETTERS: Record<string, number> = { A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17, O: 31, U: 32, I: 34, P: 35, L: 37, J: 38, K: 40, N: 45, M: 46 };
const DIGITS = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
const PAD = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92];
export const KEYS: Record<string, number> = {
  Equal: 24, Minus: 27, BracketRight: 30, BracketLeft: 33, Quote: 39, Semicolon: 41, Backslash: 42, Comma: 43, Slash: 44, Period: 47, Backquote: 50, IntlBackslash: 10,
  Enter: 36, Tab: 48, Space: 49, Backspace: 51, Escape: 53, CapsLock: 57, Delete: 117, Home: 115, End: 119, PageUp: 116, PageDown: 121, Insert: 114,
  ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126,
  MetaLeft: 55, MetaRight: 54, ShiftLeft: 56, ShiftRight: 60, AltLeft: 58, AltRight: 61, ControlLeft: 59, ControlRight: 62,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111,
  NumpadDecimal: 65, NumpadMultiply: 67, NumpadAdd: 69, NumpadDivide: 75, NumpadEnter: 76, NumpadSubtract: 78, NumpadEqual: 81,
};
for (const [k, v] of Object.entries(LETTERS)) KEYS['Key' + k] = v;
DIGITS.forEach((v, i) => (KEYS['Digit' + i] = v));
PAD.forEach((v, i) => (KEYS['Numpad' + i] = v));

export interface Bounds { x: number; y: number; width: number; height: number }
const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** Turns a viewer message into a helper command. Anything unexpected becomes null and is ignored. */
export function toCommand(e: InputEvent, b: Bounds, keys: Record<string, number> = KEYS): string | null {
  if (!e || typeof e !== 'object') return null;
  if (e.k === 'm' || e.k === 'd' || e.k === 'u') {
    const x = num(e.x, 0, 1), y = num(e.y, 0, 1);
    if (x === null || y === null) return null;
    const at = `${(b.x + x * (b.width - 1)).toFixed(1)} ${(b.y + y * (b.height - 1)).toFixed(1)}`;
    if (e.k === 'm') return `m ${at}`;
    return [0, 1, 2].includes(e.b) ? `${e.k} ${e.b} ${at}` : null;
  }
  if (e.k === 'w') {
    const dx = num(e.dx, -2000, 2000), dy = num(e.dy, -2000, 2000);
    return dx === null || dy === null ? null : `w ${Math.round(dx)} ${Math.round(dy)}`;
  }
  if (e.k === 'key') return typeof e.c === 'string' && Object.hasOwn(keys, e.c) ? `k ${keys[e.c]} ${e.down ? 1 : 0}` : null;
  return e.k === 'release' ? 'r' : null;
}

export class InputHelper {
  private child: ChildProcess | null = null;
  constructor(private file: string, private args: string[] = [], private log?: (line: string) => void) {}
  start() {
    if (this.child) return;
    const child = spawn(this.file, this.args, { stdio: ['pipe', this.log ? 'pipe' : 'ignore', 'ignore'] });
    this.child = child;
    child.stdout?.on('data', (d) => this.log?.(String(d)));
    child.stdin!.on('error', () => {});
    child.on('error', () => (this.child = null));
    child.on('exit', () => { if (this.child === child) this.child = null; });
  }
  send(command: string) { if (this.child?.stdin?.writable) this.child.stdin.write(command + '\n'); }
  /** Closing the pipe makes the helper let go of every held key and button, then quit. */
  stop() { this.child?.stdin?.end(); this.child = null; }
}
