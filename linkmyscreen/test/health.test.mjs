// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Health } from '../dist/test/lib.mjs';
const dir = () => mkdtempSync(path.join(tmpdir(), 'h-'));
test('a normal session does not turn on safe mode', () => { const d = dir(), h = new Health(d, '1.0.0'); h.sessionStarted(); h.sessionEnded(); assert.equal(new Health(d, '1.0.0').safe, false); });
test('dying during a session turns on safe mode, and it stays on', () => { const d = dir(); new Health(d, '1.0.0').sessionStarted(); assert.equal(new Health(d, '1.0.0').safe, true); assert.equal(new Health(d, '1.0.0').safe, true); });
test('a new version starts normally again', () => { const d = dir(); new Health(d, '1.0.0').safeNext(); assert.equal(new Health(d, '1.0.0').safe, true); assert.equal(new Health(d, '1.0.1').safe, false); });
test('the log keeps one line per event', () => { const d = dir(), h = new Health(d, '1.0.0'); h.log('a\nb'); assert.match(readFileSync(h.logFile, 'utf8'), / a b\n$/); });
