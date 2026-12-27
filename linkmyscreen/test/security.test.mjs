// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WebSocket } from 'ws';
import { Hub, Limiter, connect, hostAllowed, begin, finish, Channel, newIdentity } from '../dist/test/lib.mjs';

async function setup(opts = {}) {
  const log = { asks: [], starts: [], signals: [], ended: 0, cancelled: 0, locks: 0 };
  let now = 1e6;
  const limiter = new Limiter(() => log.locks++, () => now);
  const me = opts.identity ?? newIdentity(), saved = opts.saved ?? [];
  log.autos = []; log.remembered = [];
  const hub = new Hub({ webRoot: 'dist/web', id: () => '482913067', password: () => 'k7m-4xq', limiter,
    ask: (r) => { log.asks.push(r); if (opts.auto) setTimeout(() => hub.answer(true, opts.control ?? true, [], opts.remember ?? false)); },
    identity: () => me, trusted: (k) => saved.find((t) => t.key === k) ?? null,
    auto: (r, d) => { log.autos.push({ r, d }); setTimeout(() => hub.answer(true, d.control)); },
    remember: (k, name) => { log.remembered.push({ k, name }); saved.push({ key: k, name, control: true, files: false }); },
    askCancelled: () => log.cancelled++, start: (c) => log.starts.push(c), signal: (d) => log.signals.push(d), ended: () => log.ended++ });
  const port = await hub.listen(0, '127.0.0.1');
  const open = (id, pw, patch, trust) => new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `http://127.0.0.1:${port}` });
    const got = { code: null, accepted: null, signals: [] };
    if (patch) patch(ws);
    const c = connect(ws, id, pw, 'Test <b>PC</b>', { waiting() { got.waiting = true; }, accepted(x) { got.accepted = x; if (!trust?.waitTrusted) done({ ...got, c, got }); }, trusted(k) { got.trusted = k; if (trust?.waitTrusted) done({ ...got, c, got }); }, signal(d) { got.signals.push(d); }, closed(code) { got.code = code; done({ ...got, c, got }); } }, trust);
  });
  return { hub, port, log, open, me, saved, tick: (ms) => (now += ms) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('right password connects after Accept, and signals pass both ways', async () => {
  const s = await setup({ auto: true });
  const r = await s.open('482 913 067', 'K7M4XQ');
  assert.equal(r.accepted, true);
  assert.equal(s.log.asks[0].passwordOk, true);
  assert.equal(s.log.asks[0].name.includes('<'), false);
  r.c.send({ sdp: 'x' }); s.hub.signal({ sdp: 'y' }); await wait(50);
  assert.deepEqual(s.log.signals, [{ sdp: 'x' }]);
  assert.deepEqual(r.got.signals, [{ sdp: 'y' }]);
  assert.equal((await s.open('482913067', 'k7m4xq')).code, 'busy');
  s.hub.end(); await wait(50);
  assert.equal(r.got.code, 'ended'); assert.equal(s.log.ended, 1);
  s.hub.close();
});
test('wrong password never reaches the Accept window, and 5 tries lock the host', async () => {
  const s = await setup({ auto: true });
  for (let i = 0; i < 5; i++) assert.equal((await s.open('482913067', 'aaaaa' + i)).code, 'wrong-password');
  assert.equal(s.log.asks.length, 0); assert.equal(s.log.locks, 1);
  assert.equal((await s.open('482913067', 'k7m4xq')).code, 'locked');
  s.tick(61_000);
  assert.equal((await s.open('482913067', 'k7m4xq')).accepted, true);
  s.hub.close();
});
test('wrong passwords from a stranger do not lock out a saved computer', async () => {
  const device = newIdentity(), s = await setup({ saved: [{ key: device.public, name: 'Mac', control: true, files: false }] });
  for (let i = 0; i < 5; i++) await s.open('482913067', 'aaaaa' + i);
  assert.equal((await s.open('482913067', 'k7m4xq')).code, 'locked');
  const r = await s.open('482913067', '', null, { device, hostKey: s.me.public });
  assert.equal(r.accepted, true); r.c.close(); await wait(50); s.hub.close();
});
test('only the listed commands are open to the window that shows an internet page', () => {
  const main = readFileSync('src/main/main.ts', 'utf8'), open = [...main.matchAll(/ipcMain\.(?:on|handle)\('([\w-]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(open, ['names', 'rename', 'saved-list', 'viewer-tunnel', 'viewer-tunnel-end']);
});
test('many guesses at once cannot beat the limit', async () => {
  const s = await setup();
  const r = await Promise.all(Array.from({ length: 8 }, (_, i) => s.open('482913067', 'bbbbb' + i)));
  assert.equal(r.filter((x) => x.code === 'wrong-password').length, 5);
  assert.equal(r.filter((x) => x.code === 'locked').length, 3);
  s.hub.close();
});
test('wrong ID is refused; no password still needs Accept; decline works', async () => {
  const s = await setup();
  assert.equal((await s.open('111111111', 'k7m4xq')).code, 'wrong-id');
  const p = s.open('482913067', ''); await wait(50);
  assert.equal(s.log.asks[0].passwordOk, false); assert.equal(s.log.starts.length, 0);
  s.hub.answer(false, true);
  assert.equal((await p).code, 'declined');
  s.hub.close();
});
test('a fake host that does not know the password is refused', () => {
  const v = begin('k7m4xq', 'sid', '1'), h = begin('guess1', 'sid', '1');
  const vk = finish(v.x, h.y, 'sid', v.y, h.y), hk = finish(h.x, v.y, 'sid', v.y, h.y);
  const viewer = new Channel(vk.viewer, vk.host), fake = new Channel(hk.host, hk.viewer);
  assert.throws(() => viewer.open(fake.seal({ t: 'accepted' })));
});
test('changed and replayed messages are refused', () => {
  const k = new Uint8Array(32).fill(7), a = new Channel(k, k), b = new Channel(k, k);
  const e = a.seal({ ok: 1 }); assert.deepEqual(b.open(e), { ok: 1 });
  assert.throws(() => b.open(e));
  const c = new Channel(k, k); assert.throws(() => c.open({ ...new Channel(k, k).seal({ ok: 1 }), p: '{"ok":2}' }));
});
test('other websites cannot connect, and no other files are served', async () => {
  const s = await setup();
  const refused = (origin) => new Promise((r) => { const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`, { origin }); ws.on('error', () => r(true)); ws.on('open', () => r(false)); });
  assert.equal(await refused('https://evil.example'), true);
  assert.equal(await refused(undefined), true);
  assert.equal(hostAllowed('evil.example:47800'), false); assert.equal(hostAllowed('192.168.1.5:47800'), true);
  for (const p of ['/../package.json', '/%2e%2e/main.cjs', '/..%2fmain.cjs']) assert.equal((await fetch(`http://127.0.0.1:${s.port}${p}`)).status, 404);
  s.hub.close();
});

// ---- Saved computers
test('Remember after a password session saves this computer, and the next time it gets in without password or Accept', async () => {
  const s = await setup({ auto: true, remember: true });
  const device = newIdentity();
  const first = await s.open('482913067', 'k7m-4xq', null, { device, waitTrusted: true });
  assert.equal(first.accepted, true); assert.equal(first.trusted, s.me.public);
  assert.equal(s.log.asks[0].canRemember, true);
  assert.equal(s.log.remembered[0].k, device.public);
  first.c.close(); await wait(50);
  const second = await s.open('482913067', '', null, { device, hostKey: first.trusted });
  assert.equal(second.accepted, true); assert.equal(s.log.asks.length, 1, 'no Accept asked'); assert.equal(s.log.autos.length, 1);
  second.c.send({ sdp: 'x' }); s.hub.signal({ sdp: 'y' }); await wait(50);
  assert.deepEqual(s.log.signals, [{ sdp: 'x' }]); assert.deepEqual(second.signals, [{ sdp: 'y' }]);
  s.hub.close();
});
test('without Remember nothing is saved', async () => {
  const s = await setup({ auto: true });
  const r = await s.open('482913067', 'k7m-4xq', null, { device: newIdentity() });
  assert.equal(r.accepted, true); assert.equal(r.trusted, undefined); assert.equal(s.log.remembered.length, 0);
  s.hub.close();
});
test('an unknown computer is refused, and asking without a password over the same Wi-Fi cannot be remembered', async () => {
  const s = await setup({ auto: true, remember: true });
  const r = await s.open('482913067', '', null, { device: newIdentity(), hostKey: s.me.public });
  assert.equal(r.code, 'not-trusted'); assert.equal(s.log.autos.length, 0);
  const ask = await s.open('482913067', '', null, { device: newIdentity(), waitTrusted: false });
  assert.equal(ask.accepted, true); assert.equal(s.log.asks.at(-1).canRemember, false); assert.equal(s.log.remembered.length, 0);
  s.hub.close();
});
test('a computer pretending to be the saved one (other key) is not trusted by the viewer', async () => {
  const device = newIdentity();
  const real = newIdentity();
  const s = await setup({ saved: [{ key: device.public, name: 'Mac', control: true, files: false }] }); // its own new identity, not "real"
  const r = await s.open('482913067', '', null, { device, hostKey: real.public });
  assert.equal(r.code, 'protocol'); assert.equal(s.log.autos.length, 0);
  s.hub.close();
});
test('the meeting point cannot change the signed exchange or reuse a saved key without its secret', async () => {
  const device = newIdentity();
  const saved = [{ key: device.public, name: 'Mac', control: true, files: false }];
  // Changes the host's fresh key on the way: the host's signature no longer matches.
  const s = await setup({ saved });
  const tamper = (ws) => { const orig = ws.emit.bind(ws); ws.emit = (ev, data, ...rest) => {
    if (ev === 'message') { try { const m = JSON.parse(String(data)); if (m.t === 'tchallenge') { m.e = newIdentity().public; data = Buffer.from(JSON.stringify(m)); } } catch {} }
    return orig(ev, data, ...rest); }; };
  const r = await s.open('482913067', '', tamper, { device, hostKey: s.me.public });
  assert.equal(r.code, 'protocol'); assert.equal(s.log.autos.length, 0);
  // Someone who knows only the public key of a saved computer cannot sign for it.
  const thief = { secret: newIdentity().secret, public: device.public };
  const t = await s.open('482913067', '', null, { device: thief, hostKey: s.me.public });
  assert.notEqual(t.accepted, true); assert.equal(s.log.autos.length, 0);
  s.hub.close();
});
