// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// How fast this computer can make the picture with each video format, while a page of text scrolls. Nothing leaves the computer.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import electron from 'electron';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const app = spawn(electron, ['.', '--remote-debugging-port=9361'], { env: { ...process.env, LMS_TEST: '1', LMS_PORT: '47961', LMS_DATA: path.join(mkdtempSync(path.join(os.tmpdir(), 'lms-enc-')), 'd') }, stdio: 'ignore' });
let b, ui; for (let i = 0; i < 200 && !ui; i++) { await sleep(150); try { b ??= await puppeteer.connect({ browserURL: 'http://127.0.0.1:9361', defaultViewport: null }); ui = (await b.pages()).find((p) => p.url().endsWith('index.html')); } catch { /* starting */ } }
console.log(os.platform(), os.cpus()[0].model.trim(), os.cpus().length, 'threads');
const one = (codec, hint, bits, W, H) => ui.evaluate(async (codec, hint, bits, W, H) => {
  const words = 'invoice printer order client total paid shipping address report update please check the and for with'.split(' ');
  const page = Object.assign(document.createElement('canvas'), { width: W, height: 4000 }), p = page.getContext('2d'); p.fillStyle = '#f4f5f7'; p.fillRect(0, 0, W, 4000); p.fillStyle = '#1d1f23'; p.font = '20px sans-serif';
  for (let i = 0; i < 133; i++) p.fillText(Array.from({ length: 11 }, (_, j) => words[(i * 13 + j * 5) % words.length]).join(' '), 80, 30 + i * 30);
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d'); let top = 0;
  const timer = setInterval(() => { top = (top + 9) % (4000 - H); g.drawImage(page, 0, -top); }, 33), stream = c.captureStream(30), track = stream.getVideoTracks()[0]; track.contentHint = hint;
  const x = new RTCPeerConnection(), y = new RTCPeerConnection(); x.onicecandidate = (e) => e.candidate && y.addIceCandidate(e.candidate); y.onicecandidate = (e) => e.candidate && x.addIceCandidate(e.candidate);
  const s = x.addTrack(track, stream), t = x.getTransceivers()[0], all = RTCRtpReceiver.getCapabilities('video').codecs;
  t.setCodecPreferences([...all.filter((k) => k.mimeType === 'video/' + codec), ...all.filter((k) => /rtx|red|ulpfec/.test(k.mimeType))]);
  await x.setLocalDescription(); await y.setRemoteDescription(x.localDescription); await y.setLocalDescription(); await x.setRemoteDescription(y.localDescription);
  const q = s.getParameters(); q.encodings[0].maxBitrate = bits; q.encodings[0].maxFramerate = 30; q.degradationPreference = 'maintain-resolution'; await s.setParameters(q);
  const st = async () => { let o, m; (await x.getStats()).forEach((k) => { if (k.type === 'outbound-rtp') o = k; if (k.type === 'media-source') m = k; }); return { ...o, src: m?.frames }; };
  await new Promise((r) => setTimeout(r, 2500)); const a = await st(); await new Promise((r) => setTimeout(r, 3500)); const z = await st();
  clearInterval(timer); track.stop(); x.close(); y.close(); const n = z.framesEncoded - a.framesEncoded;
  return { codec, hint, size: `${z.frameWidth}x${z.frameHeight}`, 'screen/s': Math.round((z.src - a.src) / 3.5), 'pictures/s': Math.round(n / 3.5), 'ms each': Math.round(((z.totalEncodeTime - a.totalEncodeTime) / Math.max(1, n)) * 1000), kbit: Math.round(((z.bytesSent - a.bytesSent) * 8) / 3500), blur: Math.round((z.qpSum - a.qpSum) / Math.max(1, n)), limit: z.qualityLimitationReason, by: z.encoderImplementation };
}, codec, hint, bits, W, H);
const rows = []; for (const [c, h, bits] of [['AV1', 'text', 1e6], ['AV1', 'text', 4e6], ['VP9', 'text', 4e6], ['VP8', 'text', 4e6], ['H264', 'text', 4e6], ['AV1', 'motion', 4e6], ['VP9', 'motion', 4e6], ['VP8', 'motion', 4e6], ['H264', 'motion', 4e6]]) rows.push(await one(c, h, bits, 1920, 1080).catch((e) => ({ codec: c, hint: h, by: String(e).slice(0, 60) })));
console.table(rows); await b.disconnect(); app.kill(); await sleep(300); process.exit();
