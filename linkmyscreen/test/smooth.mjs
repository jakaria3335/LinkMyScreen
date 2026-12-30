// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Why is the picture not smooth? Follows it from the screen to the viewer, through the relay. FAR=125 acts like the US from Bangladesh
// (milliseconds each way). LIVE_RELAY=https://… uses the real server.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const N = Number(process.env.SLOT ?? 0) * 10, PORT = 8820 + N, LIVE = process.env.LIVE_RELAY, RELAY = LIVE ?? `http://127.0.0.1:${PORT}`, tmp = mkdtempSync(path.join(tmpdir(), 'lms-sm-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 40000) => { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const dev = LIVE ? null : spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', String(PORT), '--inspector-port', String(9400 + N), '--ip', '127.0.0.1', '--persist-to', path.join(tmp, 'relay'), '--show-interactive-dev-session=false'], { stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const apps = [], t = (p, s) => p.$eval(s, (e) => e.textContent.trim());
const start = async (name, n) => {
  const p = spawn(electron, ['.', `--remote-debugging-port=${9500 + N + n}`, ...(LIVE ? [] : [`--ip-address-space-overrides=127.0.0.1:${PORT}=public`])], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: String(47700 + N + n), LMS_DATA: path.join(tmp, name), LMS_RELAY: RELAY, LMS_BLOCK_DIRECT: process.env.DIRECT ? '0' : '1', LMS_FAR: process.env.FAR ?? '0' }, stdio: 'ignore' }); apps.push(p);
  const b = await until('app', () => puppeteer.connect({ browserURL: `http://127.0.0.1:${9500 + N + n}`, defaultViewport: null })), ui = await until('window', async () => (await b.pages()).find((x) => x.url().endsWith('app/index.html')));
  await until('online', async () => /^Online/.test(await t(ui, '#other-addresses'))); return { b, ui };
};
try {
  await until('meeting point', async () => (await fetch(RELAY)).ok, 60000);
  const [them, me] = await Promise.all([start('them', 1), start('me', 2)]);
  await me.ui.type('#their-id', (await t(them.ui, '#my-id')).replace(/\D/g, '')); await me.ui.type('#their-password', await t(them.ui, '#my-password')); await me.ui.click('#connect-go');
  const v = await until('viewer', async () => (await me.b.pages()).find((p) => p.url().startsWith(RELAY)));
  await until('accept', () => them.ui.$eval('#incoming', (e) => e.checkVisibility())); await them.ui.click('#accept'); await until('picture', () => v.$eval('#video', (e) => e.videoWidth > 0 && e.currentTime > 0.3));
  if (process.env.VIEW) { const [width, height] = process.env.VIEW.split('x').map(Number); await v.setViewport({ width, height, deviceScaleFactor: 1 }); await sleep(800); }
  await v.evaluate(() => { window.gaps = []; let last = 0; const f = (now) => { if (last) window.gaps.push(now - last); last = now; document.getElementById('video').requestVideoFrameCallback(f); }; document.getElementById('video').requestVideoFrameCallback(f); });
  const host = () => them.ui.evaluate(async () => { const o = {}; (await window.__lmsPc.getStats()).forEach((k) => { if (k.type === 'outbound-rtp' && k.kind === 'video') Object.assign(o, { enc: k.framesEncoded, time: k.totalEncodeTime, qp: k.qpSum, size: `${k.frameWidth}x${k.frameHeight}`, bytes: k.bytesSent, limit: k.qualityLimitationReason, again: k.retransmittedPacketsSent, wait: k.totalPacketSendDelay, pk: k.packetsSent, target: k.targetBitrate }); if (k.type === 'media-source') o.src = k.frames; if (k.type === 'candidate-pair' && k.nominated) { o.up = k.availableOutgoingBitrate; o.rtt = k.currentRoundTripTime; } }); return o; });
  const rows = [];
  for (const [scene, secs] of [['still', 5], ['scroll', 3], ['scroll', 6], ['typing', 4], ['scroll', 6]]) {
    await them.ui.evaluate((s) => { window.lmsScene = s; }, scene); await sleep(700); await v.evaluate(() => { window.gaps.length = 0; });
    const a = await host(); await sleep(secs * 1000); const z = await host(), g = (await v.evaluate(() => window.gaps)).sort((x, y) => x - y), n = Math.max(1, z.enc - a.enc);
    rows.push({ scene, 'screen/s': Math.round((z.src - a.src) / secs), 'made/s': Math.round((z.enc - a.enc) / secs), 'shown/s': Math.round(g.length / secs), 'worst gap ms': Math.round(g.at(-1) ?? 0), 'make ms': Math.round((z.time - a.time) / n * 1000), 'wait ms': Math.round((z.wait - a.wait) / Math.max(1, z.pk - a.pk) * 1000), kbit: Math.round((z.bytes - a.bytes) * 8 / secs / 1000), 'speed guess': Math.round((z.up ?? 0) / 1000), target: Math.round((z.target ?? 0) / 1000), blur: Math.round((z.qp - a.qp) / n), limit: z.limit, 'delay ms': Math.round(z.rtt * 1000), size: z.size });
  }
  const lamp = (id) => v.$eval(`#${id}`, (e) => `${e.textContent.trim()} [${e.className.replace('netlight', '').trim()}] ${e.title}`);
  await until('lights', async () => !/Checking/.test(await lamp('light-you') + await lamp('light')), 15000);
  console.log(await lamp('light-you')); console.log(await lamp('light')); console.log('meter', await t(v, '#meter'));
  if (process.env.SHOT) await v.screenshot({ path: process.env.SHOT });
  const worst = Math.min(...rows.filter((r) => r.scene === 'scroll').map((r) => r['shown/s'])), gap = Math.max(...rows.map((r) => r['worst gap ms']));
  if (process.env.CHECK) { if (worst < 24 || gap > 400) throw new Error(`not smooth: ${worst} pictures a second, a gap of ${gap} ms`); if (process.env.LMS_SLOW_LINE && (!/^Them: (Slow|Internet)/.test(await lamp('light')) || !/^You: Good/.test(await lamp('light-you')))) throw new Error('the lights point at the wrong side'); console.log('ALL OK'); }
  console.log(`FAR=${process.env.FAR ?? 0} ${LIVE ? 'live server' : ''}`); console.table(rows); await v.click('#end'); await sleep(300); await them.b.disconnect(); await me.b.disconnect();
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; }
finally { for (const p of [...apps, dev]) if (p) { if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } } else p.kill('SIGINT'); } await sleep(500); process.exit(); }
