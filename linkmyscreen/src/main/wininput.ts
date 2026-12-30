// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Mouse and keyboard on Windows, through the SendInput function of Windows itself.
// Takes the same text commands as the Mac helper, so the rest of the app does not care which system it runs on.

// Physical key positions (KeyboardEvent.code) to Windows scan codes. 0xE0xx means an "extended" key.
const SCAN: Record<string, number> = {
  Escape: 0x01, Minus: 0x0c, Equal: 0x0d, Backspace: 0x0e, Tab: 0x0f, BracketLeft: 0x1a, BracketRight: 0x1b, Enter: 0x1c,
  ControlLeft: 0x1d, Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2a, Backslash: 0x2b, Comma: 0x33, Period: 0x34,
  Slash: 0x35, ShiftRight: 0x36, NumpadMultiply: 0x37, AltLeft: 0x38, Space: 0x39, CapsLock: 0x3a, NumLock: 0x45, ScrollLock: 0x46,
  NumpadSubtract: 0x4a, NumpadAdd: 0x4e, NumpadDecimal: 0x53, IntlBackslash: 0x56, F11: 0x57, F12: 0x58, NumpadEqual: 0x59,
  NumpadEnter: 0xe01c, ControlRight: 0xe01d, NumpadDivide: 0xe035, PrintScreen: 0xe037, AltRight: 0xe038, Home: 0xe047, ArrowUp: 0xe048,
  PageUp: 0xe049, ArrowLeft: 0xe04b, ArrowRight: 0xe04d, End: 0xe04f, ArrowDown: 0xe050, PageDown: 0xe051, Insert: 0xe052, Delete: 0xe053,
  MetaLeft: 0xe05b, MetaRight: 0xe05c, ContextMenu: 0xe05d,
};
'QWERTYUIOP'.split('').forEach((k, i) => (SCAN['Key' + k] = 0x10 + i));
'ASDFGHJKL'.split('').forEach((k, i) => (SCAN['Key' + k] = 0x1e + i));
'ZXCVBNM'.split('').forEach((k, i) => (SCAN['Key' + k] = 0x2c + i));
'1234567890'.split('').forEach((k, i) => (SCAN['Digit' + k] = 0x02 + i));
for (let i = 1; i <= 10; i++) SCAN['F' + i] = 0x3a + i;
[0x52, 0x4f, 0x50, 0x51, 0x4b, 0x4c, 0x4d, 0x47, 0x48, 0x49].forEach((v, i) => (SCAN['Numpad' + i] = v));
export const WIN_KEYS = SCAN;

const MOUSE = 0, KEYBOARD = 1;
const MOVE = 0x1, LEFTDOWN = 0x2, LEFTUP = 0x4, RIGHTDOWN = 0x8, RIGHTUP = 0x10, MIDDLEDOWN = 0x20, MIDDLEUP = 0x40;
const WHEEL = 0x800, HWHEEL = 0x1000, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
const EXTENDED = 0x1, KEYUP = 0x2, SCANCODE = 0x8;
const SIZE = 40; // sizeof(INPUT) on 64-bit Windows

/** One INPUT structure for a mouse event, laid out as 64-bit Windows expects it. */
export function mouseInput(dx: number, dy: number, data: number, flags: number): Buffer {
  const b = Buffer.alloc(SIZE);
  b.writeUInt32LE(MOUSE, 0);
  b.writeInt32LE(dx, 8); b.writeInt32LE(dy, 12);
  b.writeInt32LE(data, 16); b.writeUInt32LE(flags, 20);
  return b;
}
/** One INPUT structure for a key, by scan code so it does not depend on the keyboard layout. */
export function keyInput(scan: number, up: boolean): Buffer {
  const b = Buffer.alloc(SIZE);
  b.writeUInt32LE(KEYBOARD, 0);
  b.writeUInt16LE(0, 8); b.writeUInt16LE(scan & 0xff, 10);
  b.writeUInt32LE(SCANCODE | (scan > 0xff ? EXTENDED : 0) | (up ? KEYUP : 0), 12);
  return b;
}

export interface WinNative {
  /** How many inputs Windows took: 0 means it blocked them. */
  send(input: Buffer): number;
  /** The whole desktop across all screens, in real pixels. */
  desktop(): { x: number; y: number; width: number; height: number };
  /** Windows is set to a left-handed mouse. It then also swaps the buttons we send. */
  swapped(): boolean;
}
export type ToPixels = (x: number, y: number) => { x: number; y: number };

const BUTTON: Record<number, [number, number]> = { 0: [LEFTDOWN, LEFTUP], 1: [MIDDLEDOWN, MIDDLEUP], 2: [RIGHTDOWN, RIGHTUP] };

export class WinInput {
  private on = false;
  /** Held buttons, with the event that lets go of each: the setting may change while one is held. */
  private buttons = new Map<number, number>();
  private keys = new Set<number>();
  constructor(private native: WinNative | null, private toPixels: ToPixels, private blocked: () => void = () => {}) {}
  private put(b: Buffer) { if (this.native && this.native.send(b) === 0) this.blocked(); }
  start() { this.on = !!this.native; }
  stop() { this.release(); this.on = false; }
  private absolute(x: number, y: number) {
    const p = this.toPixels(x, y), d = this.native!.desktop();
    const span = (v: number, from: number, size: number) => Math.round(Math.min(1, Math.max(0, (v - from) / Math.max(1, size - 1))) * 65535);
    return [span(p.x, d.x, d.width), span(p.y, d.y, d.height)] as const;
  }
  private moveTo(x: number, y: number) {
    const [ax, ay] = this.absolute(x, y);
    this.put(mouseInput(ax, ay, 0, MOVE | ABSOLUTE | VIRTUALDESK));
  }
  private key(scan: number, down: boolean) {
    if (down) this.keys.add(scan); else if (!this.keys.delete(scan)) return;
    this.put(keyInput(scan, !down));
  }
  private release() {
    if (!this.native) return;
    for (const up of this.buttons.values()) this.native.send(mouseInput(0, 0, 0, up));
    this.buttons.clear();
    for (const k of [...this.keys]) this.key(k, false);
  }
  /** Same commands as the Mac helper: m x y, d b x y, u b x y, w dx dy, k code down, r. */
  send(command: string) {
    if (!this.on || !this.native) return;
    const [c, ...rest] = command.split(' ');
    const n = rest.map(Number);
    if (!n.every((v) => Number.isFinite(v) && Math.abs(v) < 1e6)) return;
    if (c === 'm' && n.length === 2) this.moveTo(n[0], n[1]);
    else if ((c === 'd' || c === 'u') && n.length === 3 && BUTTON[n[0]]) {
      const b = n[0];
      if (c === 'u' && !this.buttons.has(b)) return;
      this.moveTo(n[1], n[2]);
      if (c === 'd') {
        // Swap left and right first, so that after Windows swaps them again the click is the one that was meant.
        const [down, up] = BUTTON[b !== 1 && this.native.swapped() ? 2 - b : b];
        this.buttons.set(b, up); this.put(mouseInput(0, 0, 0, down));
      } else { const up = this.buttons.get(b)!; this.buttons.delete(b); this.put(mouseInput(0, 0, 0, up)); }
    } else if (c === 'w' && n.length === 2) {
      // Browsers count about 100 pixels for one wheel step, Windows counts 120.
      const v = Math.round(-n[1] * 1.2), h = Math.round(n[0] * 1.2);
      if (v) this.put(mouseInput(0, 0, Math.max(-12000, Math.min(12000, v)), WHEEL));
      if (h) this.put(mouseInput(0, 0, Math.max(-12000, Math.min(12000, h)), HWHEEL));
    } else if (c === 'k' && n.length === 2 && Object.values(SCAN).includes(n[0])) this.key(n[0], n[1] === 1);
    else if (c === 'r' && n.length === 0) this.release();
  }
}

/** Loads SendInput from Windows. Only called on Windows. */
export function loadWindows(): WinNative | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    // Real pixels on screens with scaling. Does nothing when the app already set it.
    try { user32.func('__stdcall', 'SetProcessDpiAwarenessContext', 'int32', ['intptr'])(-4); } catch { /* older Windows */ }
    const SendInput = user32.func('__stdcall', 'SendInput', 'uint32', ['uint32', 'void *', 'int32']);
    const GetSystemMetrics = user32.func('__stdcall', 'GetSystemMetrics', 'int32', ['int32']);
    return {
      send: (input) => SendInput(1, input, SIZE) as number,
      desktop: () => ({ x: GetSystemMetrics(76), y: GetSystemMetrics(77), width: GetSystemMetrics(78), height: GetSystemMetrics(79) }),
      swapped: () => GetSystemMetrics(23) !== 0,
    };
  } catch { return null; }
}
