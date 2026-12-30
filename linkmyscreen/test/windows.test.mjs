// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { WinInput, WIN_KEYS, mouseInput, keyInput, toCommand } from '../dist/test/lib.mjs';

function fake() {
  const sent = [];
  const native = { send: (b) => sent.push(b), desktop: () => ({ x: 0, y: 0, width: 1921, height: 1081 }), swapped: () => native.left };
  const read = (b) => b.readUInt32LE(0) === 0
    ? { mouse: true, dx: b.readInt32LE(8), dy: b.readInt32LE(12), data: b.readInt32LE(16), flags: b.readUInt32LE(20) }
    : { key: true, scan: b.readUInt16LE(10), flags: b.readUInt32LE(12) };
  return { native, sent, events: () => sent.map(read) };
}

test('INPUT structures have the 64-bit Windows layout', () => {
  const m = mouseInput(100, -5, -120, 0x8001);
  assert.equal(m.length, 40);
  assert.equal(m.readUInt32LE(0), 0); assert.equal(m.readInt32LE(8), 100); assert.equal(m.readInt32LE(12), -5);
  assert.equal(m.readInt32LE(16), -120); assert.equal(m.readUInt32LE(20), 0x8001);
  const k = keyInput(0xe048, true);
  assert.equal(k.length, 40); assert.equal(k.readUInt32LE(0), 1); assert.equal(k.readUInt16LE(8), 0);
  assert.equal(k.readUInt16LE(10), 0x48); assert.equal(k.readUInt32LE(12), 8 | 1 | 2);
});

test('mouse moves, clicks and scrolls become SendInput events', () => {
  const f = fake(); const w = new WinInput(f.native, (x, y) => ({ x: x * 2, y: y * 2 }));
  w.send('m 1 1'); // ignored before start
  assert.equal(f.sent.length, 0);
  w.start();
  w.send('m 480 270'); // DIP -> pixels (x2) -> 960,540 on a 1921x1081 desktop
  w.send('d 0 480 270'); w.send('u 0 480 270'); w.send('u 0 480 270'); // second up is ignored
  w.send('d 2 0 0'); w.send('u 2 0 0'); w.send('w 0 100');
  const e = f.events();
  assert.deepEqual(e[0], { mouse: true, dx: 32768, dy: 32768, data: 0, flags: 0x1 | 0x8000 | 0x4000 });
  assert.equal(e[2].flags, 0x2); assert.equal(e[4].flags, 0x4);
  assert.equal(e[6].flags, 0x8); assert.equal(e[8].flags, 0x10);
  assert.deepEqual(e[9], { mouse: true, dx: 0, dy: 0, data: -120, flags: 0x800 });
  assert.equal(e.length, 10);
});

test('keys use scan codes, extended keys are marked, and stop lets go of everything', () => {
  const f = fake(); const w = new WinInput(f.native, (x, y) => ({ x, y })); w.start();
  const b = { x: 0, y: 0, width: 100, height: 100 };
  for (const [c, down] of [['ControlLeft', true], ['KeyC', true], ['KeyC', false], ['ArrowUp', true]]) w.send(toCommand({ k: 'key', c, down }, b, WIN_KEYS));
  w.send('d 0 5 5');
  w.send('k 9999 1'); // unknown key is ignored
  w.stop();
  const k = f.events().filter((e) => e.key);
  assert.deepEqual(k.slice(0, 4).map((e) => [e.scan, e.flags]), [[0x1d, 8], [0x2e, 8], [0x2e, 10], [0x48, 9]]);
  // On stop: the held left button and Ctrl and Up are let go.
  assert.ok(f.events().some((e) => e.mouse && e.flags === 0x4));
  assert.deepEqual(k.slice(4).map((e) => [e.scan, e.flags & 2]).sort(), [[0x1d, 2], [0x48, 2]].sort());
  assert.equal(WIN_KEYS.KeyQ, 0x10); assert.equal(WIN_KEYS.KeyA, 0x1e); assert.equal(WIN_KEYS.KeyZ, 0x2c); assert.equal(WIN_KEYS.Digit0, 0x0b); assert.equal(WIN_KEYS.F10, 0x44); assert.equal(WIN_KEYS.MetaLeft, 0xe05b);
});

test('bad commands do nothing', () => {
  const f = fake(); const w = new WinInput(f.native, (x, y) => ({ x, y })); w.start();
  for (const c of ['m NaN 1', 'm 1', 'd 7 1 1', 'w 1e9 1', 'x 1 2', 'k 30', 'r 1']) w.send(c);
  assert.equal(f.sent.length, 0);
  const none = new WinInput(null, (x, y) => ({ x, y })); none.start(); none.send('m 1 1'); none.stop();
});

test('a click Windows blocks (an administrator window) is reported', () => {
  let blocked = 0;
  const native = { send: () => 0, desktop: () => ({ x: 0, y: 0, width: 1920, height: 1080 }), swapped: () => false };
  const w = new WinInput(native, (x, y) => ({ x, y }), () => blocked++);
  w.start(); w.send('d 0 10 10'); w.send('u 0 10 10');
  assert.ok(blocked >= 2);
  let ok = 0; const fine = new WinInput({ ...native, send: () => 1 }, (x, y) => ({ x, y }), () => ok++);
  fine.start(); fine.send('d 0 10 10'); fine.send('u 0 10 10'); assert.equal(ok, 0);
});
test('left and right clicks survive a left-handed mouse setting, also when it changes while a button is held', () => {
  const f = fake(), w = new WinInput(f.native, (x, y) => ({ x, y })); w.start();
  const clicks = (...c) => { f.sent.length = 0; for (const x of c) w.send(x); return f.sent.map((b) => b.readUInt32LE(20)).filter((x) => !(x & 1)); };
  assert.deepEqual(clicks('d 0 1 1', 'u 0 1 1', 'd 2 1 1', 'u 2 1 1'), [0x2, 0x4, 0x8, 0x10]);
  f.native.left = true;
  assert.deepEqual(clicks('d 0 1 1', 'u 0 1 1', 'd 2 1 1', 'u 2 1 1', 'd 1 1 1', 'u 1 1 1'), [0x8, 0x10, 0x2, 0x4, 0x20, 0x40]);
  clicks('d 0 1 1'); f.native.left = false; assert.deepEqual(clicks('u 0 1 1'), [0x10]);
  f.native.left = true; clicks('d 0 1 1'); assert.deepEqual(clicks('r'), [0x10]);
});
