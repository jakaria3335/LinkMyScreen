// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The way it is really used: a saved computer, over the internet, with real screen capture on the installed Windows app.
// Usage: node test/saved-real.mjs <host exe> <viewer exe> [installer to put over the host after saving]
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
if (process.platform !== 'win32' || !process.env.CI) { console.log('Only for automatic tests on Windows.'); process.exit(0); }
const [exe, viewerExe, setup] = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 25000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(200); } };
const ps = (c) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const all = [];
async function open(name, file, port, args = []) {
  const p = spawn(file, [`--remote-debugging-port=${port}`, '--enable-logging=stderr', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }), a = { name, p, log: '', gone: null };
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (a.log += d)); p.on('exit', (c) => { a.gone = c; }); all.push(a);
  a.b = await until(name, () => puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }), 60000);
  a.ui = await until(name + ' window', async () => (await a.b.pages()).find((x) => x.url().endsWith('app/index.html')));
  a.ui.on('console', (m) => console.log(`  ${name} says:`, m.text())); a.ui.on('pageerror', (e) => console.log(`  ${name} error:`, String(e)));
  return a;
}
const t = (p, s) => p.$eval(s, (e) => e.textContent.trim()), seen = (p, s) => p.$eval(s, (e) => e.checkVisibility());
const windowState = (cmd) => ps(`Add-Type -Name W -Namespace N -MemberDefinition '[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c,string t); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n); [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,IntPtr l);'; $p=(Get-Process | Where-Object { $_.Path -eq '${exe.replace(/\//g, '\\')}' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle; ${cmd}; "$p"`);
let viewer;
const picture = async (what, page, host) => {
  await until('picture: ' + what, () => page.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 0.5), 30000);
  const frames = () => page.$eval('#video', (v) => v.getVideoPlaybackQuality().totalVideoFrames), f = await frames();
  const box = await (await page.$('#video')).boundingBox();
  for (let i = 0; i < 16; i++) { await page.mouse.move(box.x + 200 + i * 15, box.y + 250); await sleep(400); if (host.gone !== null) throw new Error(`the host closed by itself, code ${host.gone}`); }
  const n = await frames() - f; console.log(`ok ${what}: ${await page.$eval('#video', (v) => `${v.videoWidth}x${v.videoHeight}`)}, ${n} new frames, light "${await t(page, '#light-text')}"`);
  if (!n) throw new Error('the picture is frozen: ' + what);
};
try {
  let host = await open('host', exe, 9333);
  viewer = await open('viewer', viewerExe, 9334, [`--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'v-'))}`]);
  await until('both online', async () => /^Online/.test(await t(host.ui, '#other-addresses')) && /^Online/.test(await t(viewer.ui, '#other-addresses')), 40000);
  await viewer.ui.type('#their-id', (await t(host.ui, '#my-id')).replace(/\D/g, '')); await viewer.ui.type('#their-password', await t(host.ui, '#my-password')); await viewer.ui.click('#connect-go');
  const page = await until('viewer window', async () => (await viewer.b.pages()).find((p) => p.url().startsWith('https://')));
  page.on('pageerror', (e) => console.log('  viewer error:', String(e)));
  await until('request', () => seen(host.ui, '#incoming')); await host.ui.click('#remember'); await host.ui.click('#accept');
  await picture('first time, with password', page, host);
  await page.click('#end'); await until('saved', () => seen(page, '#saved-box'));
  if (setup) {
    console.log('installing the new version over the running one'); execFileSync(setup, ['/S']); await sleep(3000); host.b.disconnect(); if (host.gone === null) { console.log('  the old one is still running'); host.p.kill(); await sleep(1500); }
    host = await open('new host', exe, 9335); await until('online again', async () => /^Online/.test(await t(host.ui, '#other-addresses')), 40000);
    console.log('now version', await t(host.ui, '#version').catch(() => 'old'));
  }
  const again = async (what) => { await page.click('#saved button.grow'); await picture(what, page, host); await page.click('#end'); await until('idle', async () => /Ready/.test(await t(host.ui, '#status'))); await sleep(500); };
  await again('saved, window open');
  console.log('minimize', windowState('[N.W]::ShowWindow($p,6)')); await sleep(800); await again('saved, window minimized'); await again('saved, still minimized');
  console.log('close', windowState('[N.W]::ShowWindow($p,9);[N.W]::SendMessage($p,0x10,0,0)')); await sleep(800); await again('saved, window closed'); await again('saved, still closed');
  if (process.env.CRASH) {
    await page.click('#saved button.grow'); await picture('before the crash', page, host);
    const c = await host.ui.createCDPSession(); c.send('Page.crash').catch(() => {});
    await until('told about the crash', async () => /stopped by itself|connection failed/i.test(await t(page, '#message')) && await seen(page, '#join'), 12000); console.log('ok told: it stopped by itself');
    await sleep(4000); const b = await until('app back', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null }), 30000);
    const ui = await until('window back', async () => (await b.pages()).find((x) => x.url().endsWith('app/index.html')));
    host = { ui, gone: null, b, p: { kill() { void b.close().catch(() => {}); } } }; await until('online again', async () => /^Online/.test(await t(ui, '#other-addresses')), 40000);
    console.log('back as', await t(ui, '#version')); await page.click('#saved button.grow'); await picture('after the crash, no password', page, host); await sleep(3000); host.p.kill();
  }
  console.log('ALL OK');
} catch (e) {
  console.log('FAILED', e.message, '| exits:', all.map((a) => `${a.name}=${a.gone}`).join(' ')); process.exitCode = 1;
  for (const a of all) { console.log(`--- ${a.name} log`); console.log(a.log.slice(-3500)); try { for (const p of await a.b.pages()) console.log('  page', p.url().slice(0, 60), await p.evaluate(() => ['status', 'message', 'host', 'light-text', 'problem'].map((i) => document.getElementById(i)?.textContent).join(' | '))); } catch { /* closed */ } }
  console.log(ps("Get-WinEvent -FilterHashtable @{LogName='Application';Id=1000,1001} -MaxEvents 4 | Format-List TimeCreated,Message").slice(0, 3000));
} finally { for (const a of all) a.p.kill(); setTimeout(() => process.exit(), 1000); }
