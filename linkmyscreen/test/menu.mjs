// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The home screen, its menu and About, in the real app. Pictures go to SHOTS.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const tmp = mkdtempSync(path.join(tmpdir(), 'lms-menu-')), shots = process.env.SHOTS ?? tmp; mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const p = spawn(electron, ['.', '--remote-debugging-port=9351'], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: '47951', LMS_DATA: path.join(tmp, 'data') }, stdio: 'ignore' });
let b;
try {
  b = await until('app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9351', defaultViewport: null }));
  const ui = await until('window', async () => (await b.pages()).find((x) => x.url().endsWith('app/index.html')));
  const errors = []; ui.on('pageerror', (e) => errors.push(String(e)));
  const t = (s) => ui.$eval(s, (e) => e.textContent.trim()), seen = (s) => ui.$eval(s, (e) => e.checkVisibility()), menu = (a) => ui.evaluate((x) => window.lms.send('test-menu', x), a);
  const log = () => readFileSync(path.join(tmp, 'data', 'log.txt'), 'utf8');
  await until('ID', async () => /\d{3} \d{3} \d{3}/.test(await t('#my-id'))); await sleep(1000);
  await ui.screenshot({ path: path.join(shots, 'home.png') });
  console.log('window', await ui.evaluate(() => `${innerWidth}x${innerHeight}`));
  const fit = await ui.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, foot: document.getElementById('version').getBoundingClientRect().bottom - innerHeight }));
  assert.ok(fit.wide <= 0, 'nothing sticks out sideways'); assert.ok(fit.foot <= 0, `the version is in view without scrolling (${fit.foot})`);
  console.log('ok everything on the home screen fits without scrolling');
  assert.ok(await ui.evaluate(() => document.getElementById('copy-password').getBoundingClientRect().right <= document.getElementById('renew').getBoundingClientRect().left));
  if (process.env.CLIPBOARD === '1') { // Changes the clipboard, so only on a computer nobody is using.
    await ui.click('#copy-password'); await sleep(500);
    const got = process.platform === 'win32' ? execFileSync('powershell', ['-Command', 'Get-Clipboard']) : execFileSync('pbpaste');
    assert.equal(String(got).trim(), await t('#my-password')); console.log('ok copy password');
  }
  await ui.setViewport({ width: 964, height: 660 }); await sleep(300); // a Windows laptop of 1366 x 768
  assert.ok(await ui.evaluate(() => document.getElementById('version').getBoundingClientRect().bottom <= innerHeight), 'fits a small laptop'); await ui.screenshot({ path: path.join(shots, 'laptop.png') }); await ui.setViewport(null); await sleep(300);
  console.log('ok fits a small laptop');
  await menu('about'); await until('About', () => seen('#about')); assert.match(await t('#about-version'), /^Version \d+\.\d+\.\d+$/);
  await sleep(300); await ui.screenshot({ path: path.join(shots, 'about.png') });
  if (process.env.SCREEN === '1') execFileSync('powershell', ['-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; [System.Windows.Forms.SendKeys]::SendWait('{ESC}'); Start-Sleep 1; [System.Windows.Forms.SendKeys]::SendWait('%h'); Start-Sleep 2; $s=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $s.Width,$s.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(shots, 'screen.png')}'); [System.Windows.Forms.SendKeys]::SendWait('{ESC}{ESC}')`]);
  await ui.evaluate(() => document.getElementById('about').close()); assert.equal(await seen('#about'), false);
  console.log('ok About shows the version');
  await menu('check'); await until('About with the answer', async () => await seen('#about') && /newest|Could not|ready/.test(await t('#checking'))); console.log('ok Check for Updates answers:', await t('#checking'));
  await menu('connect'); await until('ID box ready to type', () => ui.evaluate(() => document.activeElement.id === 'their-id' && !document.getElementById('about').open)); console.log('ok Connect to a Computer');
  for (const [a, x] of [['help', 'HOW%20TO%20USE.md'], ['source', '/LinkMyScreen'], ['report', '/issues']]) { await menu(a); await until(a, async () => log().includes(`${x}\n`)); }
  console.log('ok Help links');
  await ui.setViewport({ width: 420, height: 700 }); await sleep(300);
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a narrow window'); await ui.screenshot({ path: path.join(shots, 'narrow.png'), fullPage: true });
  console.log('ok narrow window'); assert.deepEqual(errors, []); console.log('ALL OK');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { await b?.disconnect(); p.kill(); await sleep(500); process.exit(); }
