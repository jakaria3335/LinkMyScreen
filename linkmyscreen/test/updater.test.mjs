// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Updater, newIdentity, newer, readRelease, signRelease } from '../dist/test/lib.mjs';

const maker = newIdentity(), stranger = newIdentity();
const data = Buffer.from('installer'), good = { name: 'App.exe', size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
const release = (o = {}) => ({ version: '0.6.0', notes: ['One'], files: { win: good }, ...o });

test('versions are compared as numbers', () => {
  assert.ok(newer('0.10.0', '0.9.9')); assert.ok(newer('1.0.0', '0.99.99')); assert.ok(!newer('0.5.0', '0.5.0')); assert.ok(!newer('0.4.9', '0.5.0')); assert.ok(!newer('9.0', '0.5.0'));
});
test('only a release signed by the maker is read', () => {
  const text = signRelease(release(), maker.secret);
  assert.equal(readRelease(text, maker.public).version, '0.6.0');
  assert.equal(readRelease(text, stranger.public), null);
  assert.equal(readRelease(signRelease(release(), stranger.secret), maker.public), null);
  const j = JSON.parse(text); j.body = j.body.replace('0.6.0', '0.7.0');
  assert.equal(readRelease(JSON.stringify(j), maker.public), null);
  for (const bad of ['', '{}', 'null', '{"body":1,"sig":2}']) assert.equal(readRelease(bad, maker.public), null);
});
test('file names cannot point somewhere else', () => {
  for (const name of ['../x.exe', 'a/b.exe', '.hidden', '', 'a\\b']) assert.equal(readRelease(signRelease(release({ files: { win: { ...good, name } } }), maker.secret), maker.public), null);
});
function updater(text, body = data, version = '0.5.0') {
  const seen = { found: [], quit: 0, urls: [] };
  const u = new Updater({ base: 'https://x.test/releases', key: maker.public, version, folder: path.join(mkdtempSync(path.join(tmpdir(), 'lms-up-')), 'update'), exe: '/nowhere', pid: 1, os: 'win',
    fetch: async (url) => { seen.urls.push(url); return new Response(url.endsWith('latest.json') ? text : body); }, changed() {}, found: (v) => seen.found.push(v), quit: () => seen.quit++, openPage() {} });
  u.installWindows = (f) => (seen.file = f);
  return { u, seen };
}
test('a new version is offered once, downloaded, checked and installed', async () => {
  const { u, seen } = updater(signRelease(release(), maker.secret));
  assert.equal(await u.check(), 'new'); assert.equal(await u.check(), 'new');
  assert.deepEqual(seen.found, ['0.6.0']); assert.equal(u.state.state, 'available');
  await u.install();
  assert.equal(seen.urls.at(-1), 'https://x.test/releases/download/v0.6.0/App.exe');
  assert.equal(readFileSync(seen.file, 'utf8'), 'installer'); assert.equal(seen.quit, 1);
});
test('the same or an older version is not offered', async () => {
  for (const v of ['0.6.0', '0.7.0']) { const { u, seen } = updater(signRelease(release(), maker.secret), data, v); assert.equal(await u.check(), 'latest'); assert.equal(seen.found.length, 0); assert.equal(u.state, null); }
});
test('a changed download is never installed', async () => {
  for (const body of ['installeR', 'installer and more', 'inst']) {
    const { u, seen } = updater(signRelease(release(), maker.secret), body);
    await u.check(); await u.install();
    assert.equal(seen.file, undefined); assert.equal(seen.quit, 0); assert.equal(u.state.state, 'failed'); assert.ok(u.state.message);
  }
});
