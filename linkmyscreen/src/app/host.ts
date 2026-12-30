// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Sends this computer's screen to the viewer and receives their mouse and keyboard.
import { doorCandidate } from '../shared/door';
import { shrink } from '../shared/size';
import type { Line } from '../shared/line';
import type { Net, Notice, Quality, SessionInfo, ViewerMessage } from '../shared/protocol';
declare const lms: { send(name: string, ...a: unknown[]): void; on(name: string, fn: (d: any) => void): void };

interface Start { control: boolean; files: boolean; remote: boolean; safe: boolean; os: 'mac' | 'win'; ice: RTCIceServer[]; host: string; sources: string[]; current: number }
let pc: RTCPeerConnection | null = null;
let stream: MediaStream | null = null;
let sender: RTCRtpSender | null = null;
let files: RTCDataChannel | null = null;
let quality: Quality = 'auto';
let view = { w: 0, h: 0 }; // the viewer's picture area, in real pixels
let control: RTCDataChannel | null = null;
let waiting: RTCIceCandidateInit[] = [];
let run = 0;
let netTimer = 0;
let doorTimer = 0;
let remote = false;
let line: Line | undefined; // this computer's own internet, timed by the main process
let slow = 0; // times in a row this computer needed too long for a picture
let madeBefore = { n: 0, time: 0 };

// Development only: a picture like an office screen. The test sets window.lmsScene to still, typing or scroll.
function testPicture(): MediaStream {
  const W = 1920, H = 1080, c = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = c.getContext('2d')!;
  const words = 'invoice printer order client total paid shipping address report update please check the and for with'.split(' ');
  const lines = Array.from({ length: 400 }, (_, i) => Array.from({ length: 9 + (i * 7) % 6 }, (_, j) => words[(i * 13 + j * 5) % words.length]).join(' '));
  let n = 0, typed = 0, top = 0;
  const timer = setInterval(() => {
    if (!stream && n > 60) return clearInterval(timer);
    const scene = (window as any).lmsScene ?? 'moving';
    n++;
    if (scene === 'typing' && n % 4 === 0) typed++;
    if (scene === 'scroll') top += 6;
    g.fillStyle = '#f4f5f7'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#2b3a55'; g.fillRect(0, 0, W, 56); g.fillStyle = '#fff'; g.font = '22px sans-serif'; g.fillText('Test picture  ' + (scene === 'moving' ? n : ''), 24, 36);
    g.fillStyle = '#1d1f23'; g.font = '20px sans-serif';
    for (let y = 100 - (top % 30), i = Math.floor(top / 30); y < H; y += 30, i++) g.fillText(lines[i % lines.length], 80, y);
    if (scene === 'typing') { const t = lines[0].repeat(4).slice(0, typed % 160); g.fillStyle = '#fff'; g.fillRect(80, 960, 1500, 40); g.fillStyle = '#1d1f23'; g.fillText(t + (n % 30 < 15 ? '|' : ''), 90, 988); }
    if (scene === 'moving') { g.fillStyle = '#7aa7ff'; g.fillRect((n * 8) % 1800, 450, 100, 100); }
  }, 33);
  return c.captureStream(30);
}
let safe = false;
function capture(id: string): Promise<MediaStream> {
  if (id === 'test') return Promise.resolve(testPicture());
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: safe ? 1920 : 3840, maxHeight: safe ? 1200 : 2400, maxFrameRate: safe ? 15 : 30 } } as any });
}
/** Most data per second, and pictures per second, for each quality. Low data keeps text readable on weak internet. */
const LIMITS: Record<Quality, { bits: number; fps: number; width: number }> = {
  auto: { bits: 4e6, fps: 30, width: 2560 },
  sharp: { bits: 8e6, fps: 30, width: 3840 },
  fast: { bits: 0.4e6, fps: 15, width: 1920 },
};
async function applyQuality() {
  if (!sender?.track) return;
  // "text" tells the encoder this is a screen: sharp letters, and almost nothing sent while nothing changes.
  sender.track.contentHint = 'text';
  const p = sender.getParameters();
  if (!p.encodings?.length) return;
  const l = LIMITS[quality], s = sender.track.getSettings(), w = s.width ?? 0, h = s.height ?? 0;
  const down = shrink({ w, h }, view, l.width, slow >= 3);
  p.encodings[0].maxBitrate = l.bits;
  p.encodings[0].maxFramerate = l.fps;
  p.encodings[0].scaleResolutionDownBy = down;
  // On weak internet, show fewer pictures per second rather than blurry text.
  p.degradationPreference = 'maintain-resolution';
  await sender.setParameters(p).catch(() => {});
}
/** What the encoder knows about the way out of this computer, for the viewer's connection light. */
async function report(peer: RTCPeerConnection, ch: RTCDataChannel) {
  if (ch.readyState !== 'open') return;
  let made = madeBefore, up = 0, loss = 0, fps = 0, limit: Net['limit'] = 'none';
  (await peer.getStats()).forEach((s) => {
    if (s.type === 'candidate-pair' && s.nominated && s.availableOutgoingBitrate) up = s.availableOutgoingBitrate;
    if (s.type === 'outbound-rtp' && s.kind === 'video') { fps = s.framesPerSecond ?? 0; made = { n: s.framesEncoded ?? 0, time: s.totalEncodeTime ?? 0 }; const r = s.qualityLimitationReason; limit = r === 'cpu' || r === 'bandwidth' || r === 'none' ? r : 'other'; }
    if (s.type === 'remote-inbound-rtp' && s.kind === 'video') loss = s.fractionLost ?? 0;
  });
  // A slow computer that cannot even make 15 pictures a second gets half the size.
  const n = made.n - madeBefore.n, each = n > 0 ? (made.time - madeBefore.time) / n : 0; madeBefore = made;
  if (slow < 3 && n > 5) { slow = each > 0.065 ? slow + 1 : 0; if (slow === 3) { lms.send('log', `pictures take ${Math.round(each * 1000)} ms each, sending half the size`); await applyQuality(); } }
  ch.send(JSON.stringify({ k: 'net', up: Math.round(up), loss, fps: Math.round(fps), limit, line } satisfies Net));
}
/** Newest video formats first: AV1 and VP9 need much less data for screens than VP8. */
function preferCodecs(t: RTCRtpTransceiver) {
  const all = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
  // Safe mode: the simplest format, always made by the processor and never by the graphics card.
  const order = safe ? ['video/VP8', 'video/VP9', 'video/AV1', 'video/H264'] : ['video/AV1', 'video/VP9', 'video/H264', 'video/VP8'];
  const rank = (m: string) => { const i = order.indexOf(m); return i < 0 ? 9 : i; };
  try { t.setCodecPreferences([...all].sort((a, b) => rank(a.mimeType) - rank(b.mimeType))); } catch { /* keep the browser's order */ }
}

export function stop() {
  run++;
  clearInterval(netTimer); netTimer = 0; clearTimeout(doorTimer);
  stream?.getTracks().forEach((t) => t.stop());
  pc?.close();
  pc = null; stream = null; sender = null; files = null; control = null; waiting = []; quality = 'auto'; view = { w: 0, h: 0 }; line = undefined; slow = 0; madeBefore = { n: 0, time: 0 };
}
async function start(s: Start) {
  stop();
  const mine = run; safe = s.safe; remote = s.remote;
  let current = s.current;
  try {
    const first = await capture(s.sources[current]);
    if (mine !== run) return first.getTracks().forEach((t) => t.stop());
    stream = first;
  } catch (e) { lms.send('log', `no picture: ${e}`); lms.send('end', 'no-picture'); return; }
  const peer = (pc = new RTCPeerConnection({ iceServers: s.ice ?? [] }));
  if (s.sources[0] === 'test') (window as any).__lmsPc = peer; // measured by test/smooth.mjs
  const ch = (control = peer.createDataChannel('control', { ordered: true }));
  // Mouse moves on their own lane: never resent and never waiting behind a lost message. Only the newest position matters.
  const mouse = peer.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
  mouse.onmessage = (e) => {
    let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m?.k === 'm') lms.send('input', m);
  };
  const info = () => { if (ch.readyState === 'open') ch.send(JSON.stringify({ k: 'info', host: s.host, os: s.os, remote: s.remote, control: s.control, files: s.files, screens: s.sources.length, current } satisfies SessionInfo)); };
  ch.onopen = () => { info(); if (safe) ch.send(JSON.stringify({ k: 'notice', t: 'That computer uses safe picture mode, because sharing stopped by itself before.' } satisfies Notice)); netTimer = window.setInterval(() => void report(peer, ch), 2000); };
  ch.onmessage = async (e) => {
    let m: ViewerMessage;
    try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m.k === 'quality') { if (['auto', 'sharp', 'fast'].includes(m.q)) { quality = m.q; await applyQuality(); } return; }
    if (m.k === 'view') {
      if (Number.isFinite(m.w) && Number.isFinite(m.h) && m.w > 0 && m.h > 0) { view = { w: Math.min(m.w, 8000), h: Math.min(m.h, 8000) }; await applyQuality(); }
      return;
    }
    if (m.k === 'screen') {
      if (!Number.isInteger(m.i) || !s.sources[m.i] || m.i === current) return;
      const next = await capture(s.sources[m.i]).catch(() => null);
      if (!next || mine !== run || !sender) return next?.getTracks().forEach((t) => t.stop());
      await sender.replaceTrack(next.getVideoTracks()[0]);
      stream?.getTracks().forEach((t) => t.stop());
      stream = next; current = m.i;
      lms.send('screen', current); info(); await applyQuality();
      return;
    }
    lms.send('input', m);
  };
  if (s.files) {
    files = peer.createDataChannel('files', { ordered: true });
    files.binaryType = 'arraybuffer';
    files.onmessage = (e) => lms.send('files', typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
  }
  peer.onicecandidate = (e) => { if (e.candidate) lms.send('signal', { ice: e.candidate.toJSON() }); };
  let connected = false;
  peer.onconnectionstatechange = () => {
    lms.send('log', `connection ${peer.connectionState}`);
    if (peer.connectionState === 'connected') { connected = true; setTimeout(() => void describe(peer), 4000); }
    if (peer.connectionState === 'failed') lms.send('end', connected ? undefined : 'no-route');
  };
  sender = peer.addTrack(stream.getVideoTracks()[0], stream);
  const tr = peer.getTransceivers().find((x) => x.sender === sender); if (tr) preferCodecs(tr);
  await peer.setLocalDescription(await peer.createOffer());
  await applyQuality();
  lms.send('signal', { sdp: { type: 'offer', sdp: peer.localDescription!.sdp } });
}
/** One line for the problem log: how the picture is made and sent. No addresses. */
async function describe(peer: RTCPeerConnection) {
  if (peer !== pc) return;
  const all = new Map<string, any>(); (await peer.getStats()).forEach((s) => all.set(s.id, s));
  for (const s of all.values()) if (s.type === 'outbound-rtp' && s.kind === 'video') lms.send('log', `picture ${s.frameWidth}x${s.frameHeight} ${all.get(s.codecId)?.mimeType} by ${s.encoderImplementation}, ${s.framesEncoded} frames`);
  for (const s of all.values()) if (s.type === 'candidate-pair' && s.nominated) lms.send('log', `path ${all.get(s.localCandidateId)?.candidateType} to ${all.get(s.remoteCandidateId)?.candidateType}`);
}
async function signal(d: any) {
  if (!pc) return;
  try {
    if (d.sdp?.type === 'answer') {
      await pc.setRemoteDescription(d.sdp);
      for (const c of waiting.splice(0)) await pc.addIceCandidate(c);
      await applyQuality();
      // A direct way is found within a second or two. If not, use the tunnel through the meeting point as well.
      const peer = pc;
      if (remote) doorTimer = window.setTimeout(() => { if (peer === pc && peer.connectionState !== 'connected') lms.send('tunnel'); }, 4000);
    } else if (d.ice) pc.remoteDescription ? await pc.addIceCandidate(d.ice) : waiting.push(d.ice);
  } catch (e) { lms.send('log', `signal: ${e}`); lms.send('end'); }
}
lms.on('start', (s) => void start(s));
lms.on('signal', (d) => void signal(d));
lms.on('stop', stop);
lms.on('line', (l) => { line = l; });
lms.on('door', (d) => void pc?.addIceCandidate(doorCandidate(d)).catch((e) => lms.send('log', `door: ${e}`)));
lms.on('notice', (t: string) => { if (control?.readyState === 'open') control.send(JSON.stringify({ k: 'notice', t } satisfies Notice)); });
lms.on('files', (m) => { if (files?.readyState === 'open') files.send(m); });
