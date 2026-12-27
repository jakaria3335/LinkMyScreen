// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { toCommand } from '../dist/test/lib.mjs';
const run = (lines) => execFileSync('dist/lms-input', ['--dry'], { input: lines.join('\n') + '\n' }).toString().trim().split('\n');
test('positions map to the right screen, and bad input is ignored', () => {
  const b = { x: -1920, y: 100, width: 1920, height: 1080 };
  assert.equal(toCommand({ k: 'm', x: 0, y: 0 }, b), 'm -1920.0 100.0');
  assert.equal(toCommand({ k: 'm', x: 5, y: 1 }, b), 'm -1.0 1179.0');
  for (const bad of [null, {}, { k: 'm', x: 'a', y: 1 }, { k: 'd', b: 9, x: 0, y: 0 }, { k: 'key', c: 'constructor', down: true }, { k: 'w', dx: NaN, dy: 1 }]) assert.equal(toCommand(bad, b), null);
});
test('double click, drag and shortcuts', () => {
  const out = run(['d 0 10 10', 'u 0 10 10', 'd 0 10 10', 'u 0 10 10', 'd 0 50 50', 'm 60 60', 'u 0 60 60', 'k 55 1', 'k 8 1', 'k 8 0', 'k 55 0']);
  assert.match(out[2], /^down 0 10 10 clicks=2/); assert.match(out[4], /clicks=1/); assert.match(out[5], /^drag 0 60 60/);
  assert.match(out[8], /^key 8 down flags=1048576/); assert.match(out[10], /^key 55 up flags=0/);
});
test('held keys and buttons are let go when the session ends', () => {
  const out = run(['k 56 1', 'k 0 1', 'd 0 5 5']);
  assert.deepEqual(out.slice(3).map((l) => l.split(' ').slice(0, 3).join(' ')), ['up 0 5', 'key 0 up', 'key 56 up']);
});
test('rubbish lines do nothing', () => assert.deepEqual(run(['m 1', 'x 1 2', 'k 999 1', 'd 5 1 1', 'm nan 2', 'm 3 3']), ['move 0 3 3 clicks=1 flags=0']));
