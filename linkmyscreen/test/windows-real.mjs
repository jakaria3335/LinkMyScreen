// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// On a real Windows desktop that nobody is using (GitHub's): someone far away minimizes and drags the app's own windows.
// The mouse must keep working afterwards. It really moves the mouse, so never run it on a computer in use.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
import koffi from 'koffi';
if (process.platform !== 'win32' || !process.env.CI) { console.log('Only for automatic tests on Windows.'); process.exit(0); }
const u = koffi.load('user32.dll'), dwm = koffi.load('dwmapi.dll');
const FindWindow = u.func('__stdcall', 'FindWindowW', 'intptr', ['str16', 'str16']), IsIconic = u.func('__stdcall', 'IsIconic', 'int32', ['intptr']);
const RectOf = u.func('__stdcall', 'GetWindowRect', 'int32', ['intptr', 'void *']), CursorPos = u.func('__stdcall', 'GetCursorPos', 'int32', ['void *']);
const Place = u.func('__stdcall', 'SetWindowPos', 'int32', ['intptr', 'intptr', 'int32', 'int32', 'int32', 'int32', 'uint32']), Show = u.func('__stdcall', 'ShowWindow', 'int32', ['intptr', 'int32']);
const FromPoint = u.func('__stdcall', 'WindowFromPoint', 'intptr', ['int64']), Root = u.func('__stdcall', 'GetAncestor', 'intptr', ['intptr', 'uint32']);
const over = (x, y) => Number(Root(FromPoint((BigInt(y) << 32n) | BigInt(x)), 2));
const Metric = u.func('__stdcall', 'GetSystemMetrics', 'int32', ['int32']), KeyState = u.func('__stdcall', 'GetAsyncKeyState', 'int16', ['int32']);
const Dwm = dwm.func('__stdcall', 'DwmGetWindowAttribute', 'int32', ['intptr', 'uint32', 'void *', 'uint32']);
const SwapButtons = u.func('__stdcall', 'SwapMouseButton', 'int32', ['int32']);
const ints = (n, fn) => { const b = Buffer.alloc(n * 4); fn(b); return Array.from({ length: n }, (_, i) => b.readInt32LE(i * 4)); };
const rect = (h) => ints(4, (b) => RectOf(h, b)), cursor = () => ints(2, (b) => CursorPos(b)), W = Metric(0), H = Metric(1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { let v; try { v = await fn(); } catch { v = null; } if (v) return v; if (Date.now() > end) throw new Error('timed out: ' + what); await sleep(100); } };
const app = spawn(electron, ['.', '--remote-debugging-port=9333'], { env: { ...process.env, LMS_TEST: '1', LMS_REAL_INPUT: '1', LMS_PORT: '47899', LMS_DATA: path.join(mkdtempSync(path.join(tmpdir(), 'lms-')), 'data') }, stdio: 'inherit' });
let host, chrome;
try {
  host = await until('app', () => puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null }), 60000);
  const ui = await until('window', async () => (await host.pages()).find((p) => p.url().endsWith('app/index.html')));
  const t = (p, s) => p.$eval(s, (e) => e.textContent.trim());
  await until('password', async () => (await t(ui, '#my-password')).length === 7);
  chrome = await puppeteer.launch({ executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true, defaultViewport: { width: 1200, height: 800 } });
  const page = await chrome.newPage(); await page.goto('http://127.0.0.1:47899');
  await page.type('#id', await t(ui, '#my-id')); await page.type('#password', await t(ui, '#my-password')); await page.click('#go');
  await until('request', () => ui.$eval('#incoming', (e) => e.checkVisibility())); await ui.click('#accept');
  await until('picture', () => page.$eval('#video', (v) => v.videoWidth > 0 && v.currentTime > 1));
  // A spot on the Windows desktop, as a spot on the picture the viewer sees.
  const box = await (await page.$('#video')).boundingBox(), size = await page.$eval('#video', (v) => [v.videoWidth, v.videoHeight]);
  const s = Math.min(box.width / size[0], box.height / size[1]), w = size[0] * s, h = size[1] * s;
  const at = (x, y) => [box.x + (box.width - w) / 2 + ((x + 0.5) / W) * w, box.y + (box.height - h) / 2 + ((y + 0.5) / H) * h];
  const near = (x, y) => { const c = cursor(); return Math.abs(c[0] - x) < 8 && Math.abs(c[1] - y) < 8; };
  const alive = async (what) => {
    for (const [x, y] of [[W - 60, H - 90], [60, H - 90]]) { await page.mouse.move(...at(x, y)); await until(`the mouse is stuck after ${what}`, () => near(x, y), 4000); }
    assert.equal(KeyState(1) & 0x8000, 0, `the button is still held after ${what}`);
  };
  await alive('connecting'); console.log(`ok the mouse moves on a ${W}x${H} desktop`);
  const hwnd = await until('window handle', () => Number(FindWindow(null, 'LinkMyScreen')));
  const place = async () => { Show(hwnd, 9); await sleep(500); Place(hwnd, -1, 40, 90, 700, 580, 0x40); await sleep(500); };
  await place();
  const r = rect(hwnd), caption = ints(4, (b) => Dwm(hwnd, 5, b, 16)), third = (caption[2] - caption[0]) / 3;
  const min = third > 10 ? [Math.round(r[0] + caption[0] + third / 2), Math.round(r[1] + (caption[1] + caption[3]) / 2)] : [r[2] - 115, r[1] + 15];
  await page.mouse.move(...at(...min)); await sleep(300); await page.mouse.down(); await sleep(150); await page.mouse.up();
  await until('minimized', () => IsIconic(hwnd), 4000).catch(() => {});
  await alive('clicking minimize'); assert.ok(IsIconic(hwnd), 'the window did not minimize');
  console.log('ok minimize works and the mouse keeps moving');
  // Left must stay left, also when Windows is set to a left-handed mouse.
  await ui.evaluate(() => { window.got = []; addEventListener('mousedown', (e) => window.got.push(e.button), true); });
  for (const swapped of [0, 1]) {
    SwapButtons(swapped); await place(); const q = rect(hwnd), spot = at(q[0] + 330, q[1] + 105);
    assert.equal(Metric(23) !== 0, !!swapped, 'Windows took the mouse setting');
    await ui.evaluate(() => { window.got.length = 0; }); await page.mouse.move(...spot); await sleep(300);
    for (const button of ['left', 'right']) { await page.mouse.down({ button }); await sleep(120); await page.mouse.up({ button }); await sleep(400); }
    const got = await ui.evaluate(() => window.got.join());
    console.log(`left-handed mouse ${swapped ? 'on' : 'off'}: left then right click arrived as buttons ${got}`); assert.equal(got, '0,2', 'clicks arrive as the wrong button');
  }
  SwapButtons(0); console.log('ok left and right clicks stay the same with a left-handed mouse');
  await place(); const before = rect(hwnd);
  const grab = [before[0] + 200, before[1] + 15];
  await page.mouse.move(...at(...grab)); await until('pointer on the title bar', () => near(...grab), 4000);
  console.log('dragging from', cursor(), 'window', before, 'on our window:', over(...cursor()) === hwnd);
  assert.equal(over(...cursor()), hwnd, 'another window is in the way');
  await page.mouse.down(); await sleep(700);
  for (let i = 1; i <= 10; i++) { await page.mouse.move(...at(grab[0] + i * 12, grab[1] + i * 4)); await sleep(100); }
  console.log('while dragging: pointer', cursor(), 'button', KeyState(1) & 0x8000, 'window', rect(hwnd));
  await page.mouse.up(); await sleep(500); console.log('after: pointer', cursor(), 'window', rect(hwnd)); await alive('dragging the window');
  assert.ok(rect(hwnd)[0] > before[0] + 40, 'the window did not move');
  console.log('ok dragging the window works and the mouse keeps moving');
  const bar = Number(FindWindow(null, 'LinkMyScreen session')), b = rect(bar);
  await page.mouse.move(...at(b[0] + 90, b[1] + 26)); await sleep(200); await page.mouse.down(); await sleep(200); await page.mouse.move(...at(b[0] + 150, b[1] + 40)); await sleep(200); await page.mouse.up();
  await alive('dragging the bar');
  console.log('ok dragging the bar works and the mouse keeps moving');
  const mid = rect(bar), before2 = mid[2] - mid[0], scale = before2 / 400;
  await page.mouse.move(...at(Math.round(mid[2] - 96 * scale), mid[1] + Math.round(26 * scale))); await sleep(200); await page.mouse.down(); await sleep(80); await page.mouse.up();
  await alive('making the bar smaller'); const small = rect(bar);
  assert.ok(small[2] - small[0] < before2 * 0.7, 'the bar did not get smaller');
  console.log('ok making the bar smaller works');
  const end = rect(bar); await page.mouse.move(...at(end[2] - Math.round(35 * scale), end[1] + Math.round(26 * scale))); await sleep(200); await page.mouse.down(); await sleep(80); await page.mouse.up();
  await until('ended by End on the bar', async () => /ended/.test(await t(page, '#message')), 6000);
  console.log('ok End on the bar, clicked from far away');
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e.message); process.exitCode = 1; }
finally { SwapButtons(0); host?.disconnect(); await chrome?.close().catch(() => {}); app.kill(); setTimeout(() => process.exit(), 1000); }
