// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Full run over the meeting point: real app window + real Chrome, meeting point on this computer (wrangler dev).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
// LIVE_RELAY=https://… runs the same checks against the real, deployed meeting point.
const PORT = 8789, LIVE = process.env.LIVE_RELAY, RELAY = LIVE ?? `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'lms-')), shots = process.env.SHOTS ?? tmp; mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = LIVE ? null : spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false', ...(process.env.DEV_VARS ? process.env.DEV_VARS.split(' ').flatMap((v) => ['--var', v]) : [])], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let app, out = '', chrome, host;
try {
  await until('wrangler dev', async () => (await fetch(RELAY)).ok, 90000);
  app = spawn(electron, ['.', '--remote-debugging-port=9334'], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: '47898', LMS_DATA: path.join(tmp, 'data'), LMS_RELAY: RELAY }, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.on('data', (d) => (out += d));
  host = await until('app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9334', defaultViewport: null }));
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
  await page.goto(RELAY);
  const join = async (pw) => { await page.$eval('#id', (e) => (e.value = '')); await page.type('#id', id); await page.$eval('#password', (e) => (e.value = '')); await page.type('#password', pw); await page.click('#go'); };
  await join('zzz-zzz'); await until('wrong password', async () => /Wrong password/.test(await t(page, '#message')));
  console.log('ok wrong password refused over the meeting point');
  await sleep(500);
  await join(password); await until('accept window', () => seen(ui, '#incoming'));
  assert.match(await t(ui, '#in-detail'), /Over the internet, from .*right password/);
  await ui.screenshot({ path: path.join(shots, 'app-incoming-online.png') });
  await ui.click('#allow-files'); await ui.click('#accept');
  await until('picture', () => page.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  assert.match(await t(page, '#detail'), /over the internet/);
  const a = await page.$eval('#video', (v) => v.getVideoPlaybackQuality().totalVideoFrames); await sleep(2000);
  const b = await page.$eval('#video', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
  console.log('ok picture over the meeting point,', Math.round((b - a) / 2), 'frames a second');
  await page.screenshot({ path: path.join(shots, 'web-session-online.png') });
  const box = await (await page.$('#video')).boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.click(cx, cy); await page.keyboard.press('KeyA'); 
  await until('mouse and keys', async () => /down 0 /.test(out) && /key 0 down/.test(out), 5000);
  console.log('ok mouse and keys arrive');
  await page.click('#files');
  const f = path.join(tmp, 'note.txt'); writeFileSync(f, 'from far away');
  await (await page.$('#pick')).uploadFile(f); await page.click('#send');
  await until('sent', () => page.$$eval('#mine .size', (l) => l.length && l.every((x) => x.textContent === 'Sent')));
  assert.equal(readFileSync(path.join(tmp, 'data', 'LinkMyScreen', 'note.txt'), 'utf8'), 'from far away');
  console.log('ok file sent');
  await page.click('#end'); await until('ended', async () => /ended/.test(await t(page, '#message')));
  await until('host idle', async () => /Ready/.test(await t(ui, '#status')));
  console.log('ok End');
  const bad = errors.filter((e) => !/favicon/.test(e)); assert.deepEqual(bad, []); console.log('ok no page errors');
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message, '\n', out.slice(-600)); process.exitCode = 1; }
finally { await chrome?.close().catch(() => {}); host?.disconnect(); app?.kill(); dev?.kill('SIGINT'); await sleep(500); dev?.kill('SIGKILL'); }
