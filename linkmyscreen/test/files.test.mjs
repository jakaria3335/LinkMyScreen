// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FileShare, safeName, plainName } from '../dist/test/lib.mjs';
function setup() {
  const base = fs.mkdtempSync(path.join(tmpdir(), 'lms-files-')), root = path.join(base, 'shared');
  fs.mkdirSync(root); fs.writeFileSync(path.join(base, 'secret.txt'), 'secret');
  const json = [], bytes = []; let autoAck = true;
  const share = new FileShare(root, (m) => {
    if (typeof m !== 'string') { bytes.push(Buffer.from(m)); if (autoAck) ask({ k: 'ack', id: 1, n: m.length }); } else json.push(JSON.parse(m));
  });
  const ask = (r) => share.message(JSON.stringify(r));
  const wait = async (k) => { for (let i = 0; i < 500; i++) { const at = json.findIndex((e) => e.k === k); if (at >= 0) return json.splice(at, 1)[0]; await new Promise((r) => setTimeout(r, 10)); } throw new Error('no ' + k); };
  return { base, root, share, ask, wait, json, bytes, noAck: () => (autoAck = false) };
}
test('a file is received whole, marked as a download, and never replaces another', async () => {
  const s = setup(), body = randomBytes(300_000);
  for (const want of ['clip.mp4', 'clip (2).mp4']) {
    s.ask({ k: 'put', id: 1, path: [], name: 'clip.mp4', size: body.length }); await s.wait('ready');
    for (let i = 0; i < body.length; i += 65536) s.share.message(new Uint8Array(body.subarray(i, i + 65536)));
    assert.equal((await s.wait('saved')).name, want);
    assert.ok(fs.readFileSync(path.join(s.root, want)).equals(body));
  }
  if (process.platform === 'darwin') assert.match(execFileSync('xattr', ['-p', 'com.apple.quarantine', path.join(s.root, 'clip.mp4')]).toString(), /LinkMyScreen/);
  s.ask({ k: 'put', id: 1, path: [], name: 'empty.txt', size: 0 }); await s.wait('saved');
  assert.deepEqual(fs.readdirSync(s.root).sort(), ['clip (2).mp4', 'clip.mp4', 'empty.txt']);
});
test('a file is sent whole, and waits for the receiver', async () => {
  const s = setup(), body = randomBytes(9_000_000); fs.writeFileSync(path.join(s.root, 'big.bin'), body);
  s.noAck(); s.ask({ k: 'get', id: 1, path: [], name: 'big.bin' });
  assert.equal((await s.wait('file')).size, body.length); await new Promise((r) => setTimeout(r, 200));
  const total = () => s.bytes.reduce((n, b) => n + b.length, 0);
  assert.equal(total(), 4 * 1024 * 1024, 'stops after the window is full');
  let acked = 0; while (acked < body.length) { const n = total() - acked; if (n) { acked += n; s.ask({ k: 'ack', id: 1, n }); } await new Promise((r) => setTimeout(r, 10)); }
  assert.ok(Buffer.concat(s.bytes).equals(body));
});
test('nothing outside the shared folder can be read, listed or written', async () => {
  const s = setup();
  fs.symlinkSync(path.join(s.base, 'secret.txt'), path.join(s.root, 'link.txt')); fs.symlinkSync(s.base, path.join(s.root, 'out')); fs.writeFileSync(path.join(s.root, '.hidden'), 'x');
  s.ask({ k: 'list', path: [] }); assert.deepEqual((await s.wait('list')).items, []);
  for (const r of [
    { k: 'list', path: ['..'] }, { k: 'list', path: ['out'] }, { k: 'list', path: ['a/../..'] }, { k: 'list', path: '..' },
    { k: 'get', path: [], name: '../secret.txt' }, { k: 'get', path: [], name: 'link.txt' }, { k: 'get', path: ['out'], name: 'secret.txt' }, { k: 'get', path: [], name: '.hidden' },
    { k: 'put', path: ['out'], name: 'x', size: 1 }, { k: 'put', path: ['..'], name: 'x', size: 1 }, { k: 'put', path: [], name: 'x', size: -1 }, { k: 'put', path: [], name: 'x', size: 1e15 },
  ]) { s.ask({ id: 1, ...r }); await s.wait('error'); }
  s.ask({ k: 'put', id: 1, path: [], name: '../../evil.txt', size: 0 });
  const { name } = await s.wait('saved'); assert.ok(!name.includes('/') && fs.existsSync(path.join(s.root, name)));
  assert.deepEqual(fs.readdirSync(s.base).sort(), ['secret.txt', 'shared']); assert.equal(s.bytes.length, 0);
});
test('cancel, too much data and a dropped session leave no half file', async () => {
  const s = setup(), left = () => fs.readdirSync(s.root);
  s.ask({ k: 'put', id: 1, path: [], name: 'a', size: 100 }); await s.wait('ready'); s.share.message(new Uint8Array(50)); s.ask({ k: 'cancel', id: 1 }); s.share.message(new Uint8Array(50));
  s.ask({ k: 'put', id: 2, path: [], name: 'b', size: 10 }); await s.wait('ready'); s.share.message(new Uint8Array(11)); assert.equal((await s.wait('error')).id, 2); assert.deepEqual(left(), []);
  s.ask({ k: 'put', id: 3, path: [], name: 'c', size: 100 }); await s.wait('ready'); assert.equal(left().length, 1); await s.share.close(); assert.deepEqual(left(), []);
});
test('folders can be opened, and names are made safe', async () => {
  const s = setup(); fs.mkdirSync(path.join(s.root, 'Footage')); fs.writeFileSync(path.join(s.root, 'Footage', 'a.txt'), 'hi'); fs.writeFileSync(path.join(s.root, 'z.txt'), 'abc');
  s.ask({ k: 'list', path: [] }); assert.deepEqual((await s.wait('list')).items, [{ name: 'Footage', dir: true, size: 0 }, { name: 'z.txt', dir: false, size: 3 }]);
  s.ask({ k: 'list', path: ['Footage'] }); assert.equal((await s.wait('list')).items[0].name, 'a.txt');
  for (const [bad, good] of [['CON.txt', '_CON.txt'], ['nul', '_nul'], ['a.exe. .', 'a.exe'], ['x?*|"<>:y.pdf', 'x_______y.pdf'], ['console.txt', 'console.txt']]) assert.equal(safeName(bad), good);
  assert.equal(safeName('...'), 'file'); assert.equal(safeName('photo\u202egnp.app'), 'photo_gnp.app'); assert.ok(Buffer.byteLength(safeName('ছ'.repeat(300) + '.mp4')) < 255); assert.ok(safeName('ছ'.repeat(300) + '.mp4').endsWith('.mp4'));
  assert.equal(plainName('..'), false); assert.equal(plainName('ok file.txt'), true);
});
test('a received file is marked as coming from the internet', { skip: !['darwin', 'win32'].includes(process.platform) }, async () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'lms-mark-')), out = [];
  const s = new FileShare(dir, (m) => out.push(m));
  s.message(JSON.stringify({ k: 'put', id: 1, name: 'invoice.pdf', size: 2, path: [] })); s.message(new Uint8Array([1, 2]));
  for (let i = 0; i < 100 && !out.some((m) => String(m).includes('"saved"')); i++) await new Promise((r) => setTimeout(r, 50));
  const file = path.join(dir, 'invoice.pdf'); assert.deepEqual([...fs.readFileSync(file)], [1, 2]);
  if (process.platform === 'win32') assert.match(fs.readFileSync(`${file}:Zone.Identifier`, 'utf8'), /ZoneId=3/);
  else assert.match(String(execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file])), /LinkMyScreen/);
  await s.close();
});
