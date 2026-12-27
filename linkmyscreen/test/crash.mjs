// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The other computer's sharing window crashes: once while it starts sharing, and once in the middle of a session.
// The person in control must be told, and the next connection must work. Nobody sits at the other computer to fix it.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const PORT = 8794, RELAY = `http://127.0.0.1:${PORT}`, tmp = mkdtempSync(path.join(tmpdir(), 'lms-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const apps = [], browsers = [];
const open = async (name, port, debug) => {
  const p = spawn(electron, ['.', `--remote-debugging-port=${debug}`], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: String(port), LMS_DATA: path.join(tmp, name), LMS_RELAY: RELAY }, stdio: 'ignore' }); apps.push(p);
  const b = await until(name, () => puppeteer.connect({ browserURL: `http://127.0.0.1:${debug}`, defaultViewport: null })); browsers.push(b);
  return { p, b, ui: () => until(name + ' window', async () => { for (const x of await b.pages()) if (x.url().endsWith('app/index.html') && await x.evaluate(() => 1).catch(() => 0)) return x; }) };
};
const t = (p, s) => p.$eval(s, (e) => e.textContent.trim()), seen = (p, s) => p.$eval(s, (e) => e.checkVisibility());
const crash = async (page) => { const c = await page.createCDPSession(); c.send('Page.crash').catch(() => {}); };
const playing = (v) => until('picture', () => v.$eval('#video', (x) => x.videoWidth > 0 && x.currentTime > 0.5));
let viewer; const state = () => viewer.evaluate(() => ['host', 'message', 'light-text'].map((i) => { const e = document.getElementById(i); return e.checkVisibility() ? e.textContent : '-'; }).join(' | '));
try {
  await until('meeting point', async () => (await fetch(RELAY)).ok, 60000);
  const [them, me] = await Promise.all([open('them', 47894, 9341), open('me', 47893, 9342)]);
  const ui = await them.ui(), mine = await me.ui();
  await until('online', async () => /^Online/.test(await t(ui, '#other-addresses')) && /^Online/.test(await t(mine, '#other-addresses')));
  await mine.type('#their-id', (await t(ui, '#my-id')).replace(/\D/g, '')); await mine.type('#their-password', await t(ui, '#my-password')); await mine.click('#connect-go');
  viewer = await until('viewer', async () => (await me.b.pages()).find((p) => p.url().startsWith(RELAY)));
  await until('request', () => seen(ui, '#incoming')); await ui.click('#remember'); await ui.click('#accept'); await playing(viewer);
  console.log('ok first session');
  await crash(ui); const at = Date.now();
  await until('told about the crash', async () => /stopped by itself/i.test(await t(viewer, '#message')) && await seen(viewer, '#join'), 12000).catch(async (e) => { throw new Error(`${e.message}. After ${Math.round((Date.now() - at) / 1000)} s the person in control still sees: ${await state()}`); });
  console.log(`ok told after ${Date.now() - at} ms: ${await t(viewer, '#message')}`);
  // The app started again by itself, now in safe mode.
  await sleep(2500); const again = await until('app back', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9341', defaultViewport: null })); browsers.push(again);
  const back = await until('window back', async () => (await again.pages()).find((x) => x.url().endsWith('app/index.html')));
  await until('online again', async () => /^Online/.test(await t(back, '#other-addresses'))); assert.match(await t(back, '#version'), /safe picture mode/);
  await viewer.click('#saved button.grow'); await playing(viewer);
  console.log('ok it started again by itself, and the next connection shows the picture, with no password');
  await until('notice', () => seen(viewer, '#notice'));
  // A crash in safe mode: no restart, the window comes back.
  await crash(back); await until('told again', async () => /stopped/.test(await t(viewer, '#message')) && await seen(viewer, '#join'), 12000); await sleep(2500);
  await viewer.click('#saved button.grow'); await playing(viewer); console.log('ok a second crash is handled too');
  await sleep(4500);
  const log = readFileSync(path.join(tmp, 'them', 'log.txt'), 'utf8'); console.log(log.split('\n').map((l) => '  ' + l.slice(11, 170)).join('\n'));
  assert.match(log, /window stopped: crashed/); assert.match(log, /picture \d+x\d+ video\/VP8/);
  console.log('ALL OK');
} catch (e) { console.log('FAILED', e.message); process.exitCode = 1; }
finally { await Promise.all(browsers.map((b) => Promise.race([b.close().catch(() => {}), sleep(2000)]))); for (const p of apps) p.kill(); dev.kill(); setTimeout(() => process.exit(), 1500); }
