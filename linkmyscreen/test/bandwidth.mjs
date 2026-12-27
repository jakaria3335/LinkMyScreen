// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Measures how much internet a session uses for typical screens. Meeting point on this computer (wrangler dev).
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const PORT = 8791, RELAY = `http://127.0.0.1:${PORT}`, tmp = mkdtempSync(path.join(tmpdir(), 'lms-'));
const SECONDS = Number(process.env.SECONDS ?? 6), VIEW = (process.env.VIEW ?? '1280x800').split('x').map(Number);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let app, chrome, host;
const t = (page, s) => page.$eval(s, (e) => e.textContent.trim());
try {
  await until('meeting point', async () => (await fetch(RELAY)).ok, 90000);
  app = spawn(electron, ['.', '--remote-debugging-port=9338'], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: '47894', LMS_DATA: path.join(tmp, 'data'), LMS_RELAY: RELAY }, stdio: 'ignore' });
  host = await until('app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9338', defaultViewport: null }));
  const ui = await until('window', async () => (await host.pages()).find((p) => p.url().endsWith('app/index.html')));
  await until('online', async () => /^Online/.test(await t(ui, '#other-addresses')));
  const id = await t(ui, '#my-id'), password = await t(ui, '#my-password');
  chrome = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, defaultViewport: { width: VIEW[0], height: VIEW[1] } });
  const page = await chrome.newPage();
  await page.goto(RELAY); await page.type('#id', id); await page.type('#password', password); await page.click('#go');
  await until('accept window', () => ui.$eval('#incoming', (e) => e.checkVisibility()));
  await ui.click('#accept');
  await until('picture', () => page.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  const stats = () => page.evaluate(async () => {
    const pc = window.__lmsPc; if (!pc) return null;
    const r = await pc.getStats(); let v = null, codec = '', rtt = 0;
    r.forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'video') v = s; if (s.type === 'candidate-pair' && s.nominated) rtt = s.currentRoundTripTime ?? rtt; });
    if (v?.codecId) codec = r.get(v.codecId)?.mimeType ?? '';
    return v && { bytes: v.bytesReceived, frames: v.framesDecoded, w: v.frameWidth, h: v.frameHeight, codec, jitter: v.jitterBufferDelay / Math.max(1, v.jitterBufferEmittedCount), rtt };
  });
  if (!(await stats())) throw new Error('viewer does not expose its connection (window.__lmsPc)');
  const rows = [];
  for (const quality of (process.env.QUALITIES ?? 'auto').split(',')) {
    for (let i = 0; i < 4 && !(await t(page, '#quality')).toLowerCase().includes(quality); i++) await page.click('#quality');
    for (const scene of ['still', 'typing', 'scroll', 'moving']) {
      await ui.evaluate((s) => (window.lmsScene = s), scene); await sleep(2500);
      const a = await stats(); await sleep(SECONDS * 1000); const b = await stats();
      if (!a || !b) { console.log('lost at', quality, scene, await t(page, '#message').catch(() => ''), await page.evaluate(() => window.__lmsPc?.connectionState)); break; }
      const kbps = ((b.bytes - a.bytes) * 8) / SECONDS / 1000;
      rows.push({ quality, scene, 'kbit/s': Math.round(kbps), 'KB/s': Math.round(kbps / 8), fps: Math.round((b.frames - a.frames) / SECONDS), size: `${b.w}x${b.h}`, codec: b.codec.replace('video/', ''), 'buffer ms': Math.round(b.jitter * 1000) });
    }
  }
  console.table(rows);
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; }
finally { await chrome?.close().catch(() => {}); host?.disconnect(); app?.kill(); dev.kill('SIGINT'); await sleep(500); dev.kill('SIGKILL'); }
