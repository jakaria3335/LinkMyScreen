// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The online meeting point, run on this computer with wrangler dev, with a real app-side connection and viewers.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { Hub, Limiter, Relay, connect } from '../dist/test/lib.mjs';

const PORT = 8788, URL_ = `http://127.0.0.1:${PORT}`;
const state = mkdtempSync(path.join(tmpdir(), 'lms-relay-'));
const dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', state, '--show-interactive-dev-session=false'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let log = ''; dev.stdout.on('data', (d) => (log += d)); dev.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what + '\n' + log.slice(-2000)); await sleep(150); } };
const ID = '482913067', KEY = randomBytes(32).toString('hex');
let hub, relay;
try {
  await until('wrangler dev', async () => (await fetch(URL_ + '/')).ok, 90000);
  const page = await fetch(URL_ + '/');
  assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.match(await page.text(), /Control a computer/);
  console.log('ok page served with security headers');

  const viewer = (id, pw, { origin = URL_, name = 'Tester' } = {}) => new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?id=${id}`, { origin });
    const got = { signals: [] };
    ws.on('unexpected-response', (_req, res) => done({ status: res.statusCode }));
    const c = connect(ws, id, pw, name, { waiting() { got.waiting = true; }, accepted(control, ice) { Object.assign(got, { control, ice }); done({ ...got, c, got }); }, signal(d) { got.signals.push(d); }, closed(code) { got.code = code; done({ ...got, c, got }); } });
  });
  assert.equal((await viewer(ID, 'abc-def')).code, 'offline'); console.log('ok offline computer is reported');
  assert.equal((await viewer(ID, 'abc-def', { origin: 'https://evil.example' })).status, 403); console.log('ok other websites refused');

  const asks = []; let starts = [], states = [];
  let locks = 0;
  hub = new Hub({ webRoot: 'dist/web', id: () => ID, password: () => 'k7m-4xq', limiter: new Limiter(() => locks++),
    ask: (r) => { asks.push(r); setTimeout(() => hub.answer(true, true, [{ urls: ['stun:stun.cloudflare.com:3478'] }])); },
    askCancelled() {}, start: (c, remote) => starts.push([c, remote]), signal: (d) => hub.signals.push(d), ended() {} });
  hub.signals = [];
  relay = new Relay(URL_, () => ID, () => KEY, { open: (l, a) => hub.attach(l, a, true), state: (s) => states.push(s), taken() { states.push('taken'); } });
  relay.start();
  await until('online', async () => relay.state === 'online');
  console.log('ok app is online:', states.join(' > '));

  const r = await viewer(ID, 'K7M 4XQ');
  assert.equal(r.control, true); assert.deepEqual(r.ice, [{ urls: ['stun:stun.cloudflare.com:3478'] }]);
  assert.equal(asks[0].remote, true); assert.equal(asks[0].passwordOk, true); assert.match(asks[0].address, /127\.0\.0\.1|::1|unknown/);
  assert.deepEqual(starts, [[true, true]]);
  r.c.send({ sdp: 'from viewer' }); hub.signal({ sdp: 'from app' });
  await until('signals', async () => hub.signals.length && r.got.signals.length);
  assert.deepEqual(hub.signals, [{ sdp: 'from viewer' }]); assert.deepEqual(r.got.signals, [{ sdp: 'from app' }]);
  console.log('ok right password connects over the meeting point, signals pass both ways, from', asks[0].address);
  // The tunnel: only with this session's secret, only two ends, and it closes with the session.
  const TUN = randomBytes(16).toString('hex');
  const end = (token, id = ID, side = 'host') => new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/tunnel?id=${id}`, { headers: { ...(token ? { 'X-Tunnel': token } : {}), ...(side ? { 'X-End': side } : {}) } }); const e = { ws, got: [], closed: false };
    ws.on('message', (d, bin) => e.got.push([bin, d.toString('hex')])); ws.on('close', () => (e.closed = true)); ws.on('error', () => {});
    ws.on('unexpected-response', (_q, res) => done(res.statusCode)); ws.on('open', () => done(e));
  });
  assert.equal(await end(TUN), 403); relay.raw({ t: 'tun', k: TUN }); await sleep(300);
  assert.equal(await end(''), 403); assert.equal(await end(randomBytes(16).toString('hex')), 403); assert.equal(await end(TUN, '111222333'), 403);
  assert.equal(await end(TUN, ID, ''), 403);
  const old = await end(TUN), [x, y] = [await end(TUN), await end(TUN, ID, 'viewer')]; await until('old end replaced', async () => old.closed);
  x.ws.send(Buffer.from('0102', 'hex')); await until('tunnel message', async () => y.got.length); assert.deepEqual(y.got, [[true, '0102']]); assert.equal(x.got.length, 0);
  relay.raw({ t: 'tun' }); await until('tunnel closed', async () => x.closed && y.closed); assert.equal(await end(TUN), 403);
  console.log('ok the tunnel needs the secret, lets a new end replace a broken one, and closes with the session');
  hub.end(); await until('ended', async () => r.got.code === 'ended');
  console.log('ok End reaches the viewer');

  assert.equal((await viewer(ID, '')).code, 'need-password'); console.log('ok no password is refused over the internet');
  for (let i = 0; i < 5; i++) assert.equal((await viewer(ID, 'wrong-' + i)).code, 'wrong-password');
  assert.equal(locks, 1); assert.equal((await viewer(ID, 'k7m-4xq')).code, 'locked');
  console.log('ok wrong passwords are refused and 5 lock the computer');

  // Somebody else trying to take this ID.
  const thief = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/host?id=${ID}`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'register', key: randomBytes(32).toString('hex') })));
    ws.on('message', (d) => done(JSON.parse(String(d))));
  });
  assert.deepEqual(thief, { t: 'error', code: 'taken' });
  assert.equal(relay.state, 'online');
  console.log('ok another computer cannot take this ID');

  const big = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?id=${ID}`, { origin: URL_ });
    ws.on('open', () => ws.send('x'.repeat(300 * 1024)));
    ws.on('close', (code) => done(code));
  });
  assert.equal(big, 1009); console.log('ok oversized messages are refused');

  // The app's connection drops and comes back by itself.
  relay.stop(); await sleep(300);
  assert.equal((await viewer(ID, 'abc-def')).code, 'offline');
  relay.start(); await until('online again', async () => relay.state === 'online');
  console.log('ok app goes offline and back online');
  console.log('ALL OK');
} finally {
  relay?.stop(); hub?.close(); dev.kill('SIGINT'); await sleep(500); dev.kill('SIGKILL');
}
