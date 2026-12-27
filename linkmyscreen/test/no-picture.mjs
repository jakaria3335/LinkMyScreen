// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// No picture: the message must say if the other computer never sent one (no-start) or the two could not reach each other (no-route).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
// LIVE_RELAY=https://… runs the same checks against the real, deployed meeting point.
const OFF = process.argv[2] === 'no-route' ? 1 : 0;
const PORT = 8791 + OFF, LIVE = process.env.LIVE_RELAY, RELAY = LIVE ?? `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'lms-')), shots = process.env.SHOTS ?? tmp; mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = LIVE ? null : spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const mode = process.argv[2] ?? 'no-start';
const BREAK = {
  'no-start': () => {}, // the app is stopped from making its offer, below
  // Both sides talk, but no way between them is ever found.
  'no-route': () => {
    RTCPeerConnection.prototype.addIceCandidate = async () => {};
    Object.defineProperty(RTCPeerConnection.prototype, 'onicecandidate', { set() {}, configurable: true });
    const d = Object.getOwnPropertyDescriptor(RTCPeerConnection.prototype, 'localDescription');
    Object.defineProperty(RTCPeerConnection.prototype, 'localDescription', { configurable: true, get() { const v = d.get.call(this); return v && { type: v.type, sdp: v.sdp.replace(/a=candidate.*\r\n/g, '') }; } });
    const set = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = function (x) { return set.call(this, { type: x.type, sdp: x.sdp.replace(/a=candidate.*\r\n/g, '') }); };
  },
};
const WANT = { 'no-start': /did not start sending/, 'no-route': /could not reach each other/ };
let app, out = '', chrome, host;
try {
  await until('wrangler dev', async () => (await fetch(RELAY)).ok, 90000);
  app = spawn(electron, ['.', `--remote-debugging-port=${9336 + OFF}`], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: String(47896 - OFF), LMS_DATA: path.join(tmp, 'data'), LMS_RELAY: RELAY }, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.on('data', (d) => (out += d));
  host = await until('app', () => puppeteer.connect({ browserURL: `http://127.0.0.1:${9336 + OFF}`, defaultViewport: null }));
  const ui = await until('window', async () => (await host.pages()).find((p) => p.url().endsWith('app/index.html')));
  const t = (page, s) => page.$eval(s, (e) => e.textContent.trim()), seen = (page, s) => page.$eval(s, (e) => e.checkVisibility());
  await until('online', async () => /^Online/.test(await t(ui, '#other-addresses')));
  assert.equal(await t(ui, '#address'), RELAY.replace(/^https:\/\//, '')); assert.match(await t(ui, '#address-label'), /anywhere/);
  await ui.screenshot({ path: path.join(shots, 'app-home-online.png') });
  console.log('ok app shows it is online with the internet address');
  const id = await t(ui, '#my-id'), password = await t(ui, '#my-password');
  chrome = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, defaultViewport: { width: 1200, height: 800 } });
  const page = await chrome.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // RELAY_ONLY=1 (with LIVE_RELAY) forbids the direct way, like a strict firewall: the picture must pass through TURN.
  if (process.env.RELAY_ONLY) await page.evaluateOnNewDocument(() => { const R = RTCPeerConnection; window.RTCPeerConnection = class extends R { constructor(c) { super({ ...c, iceTransportPolicy: 'relay' }); } }; });
  await page.evaluateOnNewDocument(BREAK[mode]);
  // The viewer gives up after 40 seconds. Here after 10, so the test is quick and comes before the app's own 20 second check.
  await page.evaluateOnNewDocument(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 40000 ? 10000 : ms, ...a); });
  if (mode === 'no-start') await ui.evaluate(() => { RTCPeerConnection.prototype.createOffer = () => new Promise(() => {}); });
  await page.goto(RELAY);
  const join = async (pw) => { await page.$eval('#id', (e) => (e.value = '')); await page.type('#id', id); await page.$eval('#password', (e) => (e.value = '')); await page.type('#password', pw); await page.click('#go'); };
  const t0 = Date.now(); await join(password); await until('accept window', () => seen(ui, '#incoming')); await ui.click('#accept');
  const got = await until('a message', async () => { const m = await t(page, '#message'); return seen(page, '#join').then((v) => v && m && !/ask|wait/i.test(m) && m); }, 60000);
  assert.match(got, WANT[mode]); console.log(`ok ${mode} after ${Math.round((Date.now() - t0) / 1000)} s: ${got}`);
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message, '\n', out.slice(-600)); process.exitCode = 1; }
finally { await chrome?.close().catch(() => {}); host?.disconnect(); app?.kill(); dev?.kill('SIGINT'); await sleep(500); dev?.kill('SIGKILL'); }
