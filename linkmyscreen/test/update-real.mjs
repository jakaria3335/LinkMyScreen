// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// An installed app finds a new version, and one click on Update replaces it and opens it again.
// Uses separate test builds signed with a test key. Usage: node test/update-real.mjs <app exe> <folder from make-update.mjs> <new version>
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [exe, dir, version] = process.argv.slice(2), win = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(500); } };
const asked = [];
const server = createServer((q, s) => {
  asked.push(q.url); const m = /^\/releases\/(?:latest\/download|download\/v([\d.]+))\/([\w.-]+)$/.exec(q.url), f = m && path.join(dir, m[2]);
  if (!f || !existsSync(f) || (m[1] && m[1] !== version)) { s.statusCode = 404; return s.end(); }
  createReadStream(f).pipe(s);
}).listen(8099, '127.0.0.1');
const ps = (c) => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
const installed = () => (win ? ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`) : /CFBundleShortVersionString<\/key>\s*<string>([\d.]+)/.exec(readFileSync(path.join(exe, '../../Info.plist'), 'utf8'))[1]);
const pids = () => (win ? ps(`Get-Process | Where-Object { $_.Path -eq '${exe}' } | ForEach-Object Id`) : execFileSync('pgrep', ['-f', `^${exe}`], { encoding: 'utf8' })).trim().split(/\s+/).filter(Boolean);
try {
  console.log('installed before:', installed());
  const app = spawn(exe, ['--remote-debugging-port=9340'], { stdio: 'ignore' }); app.unref();
  const b = await until('app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9340', defaultViewport: null }), 60000);
  const ui = await until('window', async () => (await b.pages()).find((p) => p.url().endsWith('app/index.html')), 20000);
  await until('update offered', () => ui.$eval('#update-box', (e) => e.checkVisibility()), 40000);
  console.log('ok offered:', await ui.$eval('#update-title', (e) => e.textContent));
  if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, 'app-update.png') });
  await ui.click('#update');
  await until('old app closed', () => app.exitCode !== null || app.signalCode !== null, 90000); b.disconnect();
  await until('new version in place', () => installed().startsWith(version), 120000);
  await until('opened again', () => pids().length > 0, 60000);
  console.log('ok installed after:', installed(), 'and running again');
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message, asked); if (win) try { console.error(ps(`Get-Process | Where-Object { $_.Path -like '*LinkMyScreen*' } | Format-Table Id,StartTime,Path -AutoSize | Out-String -Width 200; Get-Content -Tail 15 "$env:APPDATA\\LinkMyScreen\\log.txt"`)); } catch { /* no log */ } process.exitCode = 1; }
finally { try { for (const p of pids()) process.kill(Number(p)); } catch { /* gone */ } server.close(); setTimeout(() => process.exit(), 500); }
