// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Every direct way is blocked: the picture, mouse and files must go through our own meeting point.
// LIVE_RELAY=https://… uses the deployed one. MEASURE=1 also measures data and messages for a still, typing and scrolling screen.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const PORT = 8794, LIVE = process.env.LIVE_RELAY, RELAY = LIVE ?? `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'lms-tun-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = LIVE ? null : spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const apps = [], browsers = [];
function start(name, port, debug) {
  // The page counts as a public website, as it does for real, so the browser's local network rules apply to the tunnel's door.
  const p = spawn(electron, ['.', `--remote-debugging-port=${debug}`, ...(LIVE ? [] : [`--ip-address-space-overrides=127.0.0.1:${PORT}=public`])], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: String(port), LMS_DATA: path.join(tmp, name), LMS_RELAY: RELAY, LMS_BLOCK_DIRECT: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const a = { p, out: '' }; p.stdout.on('data', (d) => (a.out += d)); apps.push(a); return a;
}
const t = (page, s) => page.$eval(s, (e) => e.textContent.trim()), seen = (page, s) => page.$eval(s, (e) => e.checkVisibility());
const log = (who) => { const f = path.join(tmp, who, 'log.txt'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; };
try {
  await until('meeting point', async () => (await fetch(RELAY)).ok, 60000);
  const them = start('them', 47892, 9341); start('me', 47891, 9342);
  const [hb, mb] = await Promise.all([9341, 9342].map((p) => until('app', () => puppeteer.connect({ browserURL: `http://127.0.0.1:${p}`, defaultViewport: null })))); browsers.push(hb, mb);
  const [theirUi, myUi] = await Promise.all([hb, mb].map((b) => until('window', async () => (await b.pages()).find((p) => p.url().endsWith('app/index.html')))));
  await until('both online', async () => /^Online/.test(await t(theirUi, '#other-addresses')) && /^Online/.test(await t(myUi, '#other-addresses')));
  await myUi.type('#their-id', (await t(theirUi, '#my-id')).replace(/\D/g, '')); await myUi.type('#their-password', await t(theirUi, '#my-password')); await myUi.click('#connect-go');
  const viewer = await until('viewer window', async () => (await mb.pages()).find((p) => p.url().startsWith(RELAY)));
  await until('accept window', () => seen(theirUi, '#incoming'));
  await theirUi.click('#allow-files'); const t0 = Date.now(); await theirUi.click('#accept');
  await until('picture', () => viewer.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 0.3), 40000);
  console.log(`ok picture through our own server, ${((Date.now() - t0) / 1000).toFixed(1)} s after Accept`);
  const box = await (await viewer.$('#video')).boundingBox();
  await viewer.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await viewer.keyboard.press('KeyA'); await sleep(500);
  // On Windows the test helper has no console to print to; windows-real.mjs and saved-real.mjs check the mouse there.
  if (process.platform !== 'win32') { assert.match(them.out, /down 0 /); assert.match(them.out, /key 0 down/); console.log('ok mouse and keys arrive'); }
  await viewer.click('#files'); const f = path.join(tmp, 'big.bin'); writeFileSync(f, Buffer.alloc(3e6, 7));
  const f0 = Date.now(); await (await viewer.$('#pick')).uploadFile(f); await viewer.click('#send');
  await until('sent', () => viewer.$$eval('#mine .size', (l) => l.length && l.every((x) => x.textContent === 'Sent')), 30000);
  assert.equal(readFileSync(path.join(tmp, 'them', 'LinkMyScreen', 'big.bin')).length, 3e6);
  console.log(`ok 3 MB file sent in ${((Date.now() - f0) / 1000).toFixed(1)} s`);
  await viewer.click('#files');
  if (process.env.MEASURE) for (const scene of ['still', 'typing', 'scroll']) {
    await theirUi.evaluate((s) => { window.lmsScene = s; }, scene); await sleep(4000);
    const get = () => viewer.evaluate(() => { const v = document.getElementById('video').getVideoPlaybackQuality(); return v.totalVideoFrames; });
    const a = await get(), l0 = log('them').length; await theirUi.evaluate(() => window.lms.send('tunnel-stats')); await sleep(8000);
    const b = await get(); await theirUi.evaluate(() => window.lms.send('tunnel-stats')); await sleep(200);
    const rows = [...log('them').slice(l0).matchAll(/tunnel now: (\d+) (\d+) (\d+) (\d+) (\d+)/g)].map((m) => m.slice(1).map(Number));
    const [p, q] = rows; if (q) console.log(`${scene}: ${((b - a) / 8).toFixed(0)} pictures/s, ${(((q[1] - p[1]) + (q[3] - p[3])) * 8 / 8 / 1000).toFixed(0)} kbit/s, ${(((q[0] - p[0]) + (q[2] - p[2])) / 8).toFixed(0)} messages/s, dropped ${q[4] - p[4]}`);
  }
  // SOAK=240 keeps the session open that many seconds. SOAK_THEN='command' runs a command afterwards and watches 40 seconds more.
  const frames = () => viewer.$eval('#video', (v) => v.getVideoPlaybackQuality().totalVideoFrames);
  const watch = async (seconds) => { for (let i = 0; i < seconds; i += 20) { const a = await frames(); await sleep(20000); const n = await frames() - a; console.log(`soak ${i + 20} s: ${n} pictures, ${await t(viewer, '#light-text')}`); if (n < 5) throw new Error('the picture stopped'); } };
  if (process.env.SOAK) await watch(Number(process.env.SOAK));
  // Both connections go dead without closing: the picture must come back by itself.
  if (process.env.FREEZE !== '0') for (const who of [theirUi, myUi]) {
    const z = Date.now(); await who.evaluate(() => window.lms.send('tunnel-freeze')); await sleep(1500);
    const a = await frames(); await until('repaired', async () => await frames() > a + 20, 20000);
    console.log(`ok ${who === theirUi ? 'their' : 'my'} connection went dead, picture back after ${((Date.now() - z) / 1000).toFixed(1)} s`);
  }
  if (process.env.SOAK_THEN) { execFileSync('sh', ['-c', process.env.SOAK_THEN], { stdio: 'ignore' }); console.log('ran the command'); await watch(40); }
  await until('path in the log', async () => /path/.test(log('them'))); // written 4 seconds after connecting
  await viewer.click('#end'); await until('they are idle', async () => /Ready/.test(await t(theirUi, '#status')));
  await until('tunnel closed', async () => /tunnel closed/.test(log('them')));
  await sleep(1500); for (const w of ['them', 'me']) assert.doesNotMatch(log(w), /unexpected error/); console.log('ok End closes the tunnel, no errors in either app'); console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; for (const w of ['them', 'me']) console.error(w + '\n' + log(w).split('\n').slice(-14).join('\n')); }
finally { for (const b of browsers) b.disconnect(); for (const p of [...apps.map((a) => a.p), dev]) if (p) { if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } } else p.kill('SIGINT'); } await sleep(500); dev?.kill('SIGKILL'); }
