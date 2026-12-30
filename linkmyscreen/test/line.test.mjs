// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { LineMeter, cleanLine, lights, shrink } from '../dist/test/lib.mjs';
const line = (...t) => { const m = new LineMeter(); t.forEach((x) => m.add(x)); return m.read(); };
const net = (o = {}) => ({ k: 'net', up: 5e6, loss: 0, fps: 30, limit: 'none', line: line(20, 22, 21), ...o });
test('each light shows only its own side', () => {
  let l = lights(line(10, 12, 11), net(), false); assert.deepEqual([l.you.level, l.them.level, l.between], ['good', 'good', '']);
  l = lights(line(900, 800, 850), net(), false); assert.deepEqual([l.you.level, l.them.level], ['bad', 'good']);
  l = lights(line(10, 12, 11), net({ line: line(900, 800, 850) }), false); assert.deepEqual([l.you.level, l.them.level], ['good', 'bad']);
  l = lights(line(10, null, null, 12), net(), false); assert.match(l.you.why, /2 of the last 4/);
  l = lights(line(10, 12, 11, 700), net(), false); assert.equal(l.you.level, 'ok');
  l = lights(line(10, 12, 11), net({ limit: 'cpu' }), false); assert.match(l.them.short, /busy/);
});
test('trouble in between is not blamed on a side that is fine', () => {
  const l = lights(line(10, 12), net({ loss: 0.1 }), false); assert.equal(l.you.level, 'good'); assert.equal(l.them.level, 'good'); assert.match(l.between, /10%/);
  assert.equal(lights(line(900, 900), net({ loss: 0.1 }), false).between, '');
});
test('an old app and a side without numbers yet are not called good or bad', () => {
  assert.match(lights(line(1, 2), net({ line: undefined }), true).them.short, /Update/); assert.equal(lights(undefined, null, false).you.level, '');
  assert.equal(cleanLine({ ms: 'x', jump: 1, lost: 0, of: 2 }), undefined); assert.equal(cleanLine(null), undefined); assert.equal(cleanLine({ ms: 1e9, jump: 1, lost: 0, of: 2 }).ms, 60000);
});
test('the picture is only ever made smaller by whole numbers', () => {
  const s = (w, h, vw, vh, most, slow = false) => shrink({ w, h }, { w: vw, h: vh }, most, slow);
  assert.equal(s(1920, 1080, 1103, 700, 2560), 1); assert.equal(s(1920, 1080, 900, 500, 2560), 2); assert.equal(s(3840, 2160, 2560, 1500, 2560), 2);
  assert.equal(s(2940, 1912, 2560, 1500, 2560), 2); assert.equal(s(3840, 2160, 3840, 2160, 3840), 1); assert.equal(s(1920, 1080, 0, 0, 2560), 1);
  assert.equal(s(1920, 1080, 1920, 1080, 2560, true), 2); assert.equal(s(3840, 2160, 100, 100, 2560), 4); assert.equal(s(0, 0, 100, 100, 2560), 1);
});
