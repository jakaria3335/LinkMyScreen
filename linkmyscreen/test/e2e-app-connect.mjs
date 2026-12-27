// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// "Control another computer" inside the app: one app connects to another through the meeting point (wrangler dev, or LIVE_RELAY=https://…).
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const PORT = 8790, LIVE = process.env.LIVE_RELAY, RELAY = LIVE ?? `http://127.0.0.1:${PORT}`;
const tmp = mkdtempSync(path.join(tmpdir(), 'lms-')), shots = process.env.SHOTS ?? tmp; mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = LIVE ? null : spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const apps = [], browsers = [];
function start(name, port, debug) {
  const p = spawn(electron, ['.', `--remote-debugging-port=${debug}`], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: String(port), LMS_DATA: path.join(tmp, name), LMS_RELAY: RELAY }, stdio: ['ignore', 'pipe', 'pipe'] });
  const a = { p, out: '' }; p.stdout.on('data', (d) => (a.out += d)); apps.push(a); return a;
}
const t = (page, s) => page.$eval(s, (e) => e.textContent.trim()), seen = (page, s) => page.$eval(s, (e) => e.checkVisibility());
try {
  await until('meeting point', async () => (await fetch(RELAY)).ok, 90000);
  const them = start('them', 47896, 9336), me = start('me', 47895, 9337);
  const hb = await until('their app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9336', defaultViewport: null })); browsers.push(hb);
  const mb = await until('my app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9337', defaultViewport: null })); browsers.push(mb);
  const theirUi = await until('their window', async () => (await hb.pages()).find((p) => p.url().endsWith('app/index.html')));
  const myUi = await until('my window', async () => (await mb.pages()).find((p) => p.url().endsWith('app/index.html')));
  await until('both online', async () => /^Online/.test(await t(theirUi, '#other-addresses')) && /^Online/.test(await t(myUi, '#other-addresses')));
  assert.ok(await seen(myUi, '#connect-card'));
  await myUi.screenshot({ path: path.join(shots, 'app-home-connect.png') });
  console.log('ok Connect box is on the home screen');
  const id = (await t(theirUi, '#my-id')).replace(/\D/g, ''), password = await t(theirUi, '#my-password');
  // Mistakes are caught in the app.
  await myUi.type('#their-id', '123'); await myUi.click('#connect-go');
  assert.match(await t(myUi, '#connect-message'), /9 numbers/);
  await myUi.$eval('#their-id', (e) => (e.value = '')); await myUi.type('#their-id', id); await myUi.click('#connect-go');
  assert.match(await t(myUi, '#connect-message'), /password/);
  console.log('ok missing ID or password is caught');
  await myUi.type('#their-password', password); await myUi.click('#connect-go');
  assert.equal(await myUi.$eval('#their-password', (e) => e.value), '');
  const viewer = await until('viewer window', async () => (await mb.pages()).find((p) => p.url().startsWith(RELAY)));
  const errors = []; viewer.on('pageerror', (e) => errors.push(String(e)));
  await until('accept window', () => seen(theirUi, '#incoming'));
  assert.match(await t(theirUi, '#in-name'), /LinkMyScreen on Mac wants to connect/);
  assert.match(await t(theirUi, '#in-detail'), /right password/);
  console.log('ok they get the request, named "LinkMyScreen on Mac"');
  assert.ok(await seen(theirUi, '#remember-row'));
  await theirUi.click('#remember');
  await theirUi.click('#allow-files'); await theirUi.click('#accept');
  await until('picture', () => viewer.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  await viewer.screenshot({ path: path.join(shots, 'app-viewer-session.png') });
  console.log('ok their screen shows in a new window');
  const box = await (await viewer.$('#video')).boundingBox();
  await viewer.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await viewer.keyboard.press('KeyA'); await sleep(400);
  assert.match(them.out, /down 0 /); assert.match(them.out, /key 0 down/);
  console.log('ok mouse and keys arrive');
  // A file from their shared folder lands in my Downloads.
  mkdirSync(path.join(tmp, 'them', 'LinkMyScreen'), { recursive: true }); writeFileSync(path.join(tmp, 'them', 'LinkMyScreen', 'invoice.txt'), 'print me');
  await viewer.click('#files'); await viewer.click('#refresh');
  await until('their file', () => viewer.$$eval('#theirs li button', (l) => l.some((b) => /invoice/.test(b.textContent))));
  await viewer.click('#theirs li button'); await viewer.click('#save');
  const saved = path.join(tmp, 'me', 'downloads', 'invoice.txt');
  await until('saved', async () => existsSync(saved) && readFileSync(saved, 'utf8') === 'print me');
  console.log('ok file from their computer saved to Downloads');
  await viewer.click('#end'); await until('ended', async () => /ended/.test(await t(viewer, '#message')));
  await until('they are idle', async () => /Ready/.test(await t(theirUi, '#status')));
  console.log('ok End');
  // Saved computer: shown on both sides, and the next connection needs no password and no Accept.
  await until('saved on my side', () => seen(myUi, '#my-saved-box'));
  await until('saved on their side', () => seen(theirUi, '#trusted-box'));
  assert.match(await t(theirUi, '#trusted'), /LinkMyScreen on Mac/);
  await theirUi.screenshot({ path: path.join(shots, 'app-trusted-list.png') });
  await myUi.screenshot({ path: path.join(shots, 'app-my-saved.png') });
  console.log('ok Remember saved it on both sides');
  // My own name for it, typed on the home screen.
  const button = (page, list, label) => page.evaluate((l, b) => [...document.querySelectorAll(`${l} button`)].find((x) => x.textContent === b).click(), list, label);
  await button(myUi, '#my-saved', 'Rename');
  await myUi.type('#my-saved input', 'Front desk PC'); await myUi.screenshot({ path: path.join(shots, 'app-rename.png') });
  await sleep(3500); assert.equal(await myUi.$eval('#my-saved input', (e) => e.value), 'Front desk PC'); // a refresh does not close it
  await myUi.keyboard.press('Enter');
  await until('my name on the home screen', async () => /^Front desk PC · /.test(await t(myUi, '#my-saved .saved-name')));
  await until('my name in the open window', async () => /^Front desk PC · /.test(await t(viewer, '#saved button.grow')));
  await myUi.screenshot({ path: path.join(shots, 'app-renamed.png') });
  console.log('ok my own name shows in both places');
  const count = (await mb.pages()).filter((p) => p.url().startsWith(RELAY)).length;
  await myUi.click('#my-saved button');
  const v2 = await until('second viewer', async () => { const l = (await mb.pages()).filter((p) => p.url().startsWith(RELAY)); return l.length > count && l.at(-1); });
  await until('picture again', () => v2.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  assert.equal(await seen(theirUi, '#incoming').catch(() => false), false);
  await until('they are controlled', async () => /Being controlled/.test(await t(theirUi, '#status')));
  console.log('ok saved computer connects with no password and no Accept');
  await until('my name during the session', async () => (await t(v2, '#host')) === 'Front desk PC');
  await v2.screenshot({ path: path.join(shots, 'app-named-session.png') });
  // Their End button in their app window stops a saved computer's session too.
  await theirUi.click('#end');
  await until('ended by their app End', async () => /ended/.test(await t(v2, '#message')));
  await until('they are idle again', async () => /Ready/.test(await t(theirUi, '#status')));
  console.log('ok their End in the app window ends it');
  // And their End on the bar.
  // Renaming from the other window works too, and an empty name brings back the computer's own.
  await button(v2, '#saved', 'Rename'); await v2.$eval('#saved input', (e) => (e.value = '')); await v2.keyboard.press('Enter');
  await until('own name again', async () => !/Front desk/.test(await t(myUi, '#my-saved .saved-name')));
  console.log('ok an empty name brings back the computer\'s own name');
  await v2.click('#saved button.grow');
  await until('picture 3', () => v2.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  const theirBar = await until('their bar', async () => (await hb.pages()).find((p) => p.url().includes('bar.html')));
  await theirBar.click('#end');
  await until('ended by their bar End', async () => /ended/.test(await t(v2, '#message')));
  await until('they are idle 3', async () => /Ready/.test(await t(theirUi, '#status')));
  assert.equal((await hb.pages()).some((p) => p.url().includes('bar.html')), false);
  console.log('ok their End on the bar ends it, and the bar goes away');
  await v2.click('#saved button.grow');
  await until('picture 4', () => v2.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  // Removing it ends the session at once and the saved entry stops working.
  await theirUi.evaluate(() => { window.confirm = () => true; });
  await theirUi.click('#trusted button');
  await until('ended by remove', async () => /ended/.test(await t(v2, '#message')));
  await until('their list empty', async () => !(await seen(theirUi, '#trusted-box')));
  await v2.click('#saved button.grow');
  await until('refused', async () => /no longer lets this one in/.test(await t(v2, '#message')));
  await until('forgotten on my side', async () => !(await seen(myUi, '#my-saved-box')));
  console.log('ok Remove ends it, and that computer needs the password again');
  assert.deepEqual(errors, []); console.log('ok no page errors');
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message, '\n', apps.map((a) => a.out.slice(-400)).join('\n---\n')); process.exitCode = 1; }
finally { for (const b of browsers) b.disconnect(); for (const a of apps) a.p.kill(); dev?.kill('SIGINT'); await sleep(500); dev?.kill('SIGKILL'); }
