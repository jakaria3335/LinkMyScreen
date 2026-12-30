// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import { LineMeter, cleanLine, lights } from '../shared/line';
import { connect } from '../shared/client';
import { doorCandidate } from '../shared/door';
import { identityFrom, isKey, newIdentity, type Identity } from '../shared/trust';
import type { ErrorCode, InputEvent, Net, Quality, SessionInfo, ViewerMessage } from '../shared/protocol';
import { attach, detach, addFiles } from './files';
import { renameRow } from '../ui/rename';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video'), stage = $('stage');
const TEXT: Record<ErrorCode, string> = {
  'wrong-id': 'That ID does not match this computer. Check it and try again.',
  'wrong-password': 'Wrong password. Check it and try again.',
  locked: 'Too many wrong passwords. Wait a minute, then use the new password shown on the other computer.',
  busy: 'Someone else is already connected to that computer.',
  declined: 'The other person declined.',
  timeout: 'Nobody answered on the other computer.',
  ended: 'The session has ended.',
  protocol: 'The connection failed. If you just declined or failed a try, wait 10 seconds and try again.',
  offline: 'That computer is not online right now. Ask them to open LinkMyScreen, then try again.',
  'need-password': 'Over the internet you need the password shown in LinkMyScreen on the other computer.',
  crashed: 'LinkMyScreen stopped by itself on the other computer. It is starting again there. Wait 15 seconds, then connect again.',
  'no-picture': 'The other computer could not share its screen. It may be locked, or showing a Windows permission question.',
  'no-start': 'The other computer answered, but did not start sending its picture. Close LinkMyScreen there, update it, open it again, then connect.',
  'no-route': 'The two computers could not reach each other directly. A firewall or the internet on one side is blocking it. Update LinkMyScreen on both computers and connect from the LinkMyScreen app, not from Chrome: the app can go around this.',
  'not-trusted': 'That computer no longer lets this one in without a password. Ask for the password shown on it.',
};
const isMac = /Mac/i.test(navigator.platform);
const deviceName = `${/Electron\//.test(navigator.userAgent) ? 'LinkMyScreen' : /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome'} on ${isMac ? 'Mac' : /Win/i.test(navigator.platform) ? 'Windows' : /CrOS/.test(navigator.userAgent) ? 'Chromebook' : 'another computer'}`;

// Saved computers. This browser keeps its own signing key and the keys of computers that agreed to remember it.
interface SavedHost { host: string; name: string }
function device(): Identity {
  const old = identityFrom(localStorage.getItem('lms-device'));
  if (old) return old;
  const fresh = newIdentity(); localStorage.setItem('lms-device', fresh.secret); return fresh;
}
function savedHosts(): Record<string, SavedHost> {
  try {
    const v = JSON.parse(localStorage.getItem('lms-saved') ?? '{}'), out: Record<string, SavedHost> = {};
    for (const [id, h] of Object.entries<any>(v)) if (/^\d{9}$/.test(id) && isKey(h?.host)) out[id] = { host: h.host, name: String(h.name ?? id).slice(0, 60) };
    return out;
  } catch { return {}; }
}
// Your own names for saved computers. Inside the app the app keeps them, so its home screen shows the same ones.
interface App { saved(list: unknown): void; names?(fn: (n: Record<string, string>) => void): void; rename?(id: string, name: string): void; tunnel?(id: string, token: string): Promise<{ ip: string; port: number } | null>; tunnelEnd?(): void }
const app = (window as any).lmsApp as App | undefined;
let names: Record<string, string> = {};
function rename(id: string, name: string) {
  if (app?.rename) return app.rename(id, name);
  if (name) names[id] = name.slice(0, 40); else delete names[id];
  localStorage.setItem('lms-names', JSON.stringify(names)); drawSaved();
}
if (!app?.names) try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem('lms-names') ?? '{}'))) if (/^\d{9}$/.test(k) && typeof v === 'string') names[k] = v.slice(0, 40); } catch { /* start without names */ }
function setSaved(all: Record<string, SavedHost>) {
  localStorage.setItem('lms-saved', JSON.stringify(all));
  drawSaved();
}
function drawSaved() {
  const all = savedHosts(), ids = Object.keys(all);
  $('saved-box').hidden = !ids.length;
  $('saved').replaceChildren(...ids.map((id) => {
    const li = document.createElement('li'), go = document.createElement('button'), edit = document.createElement('button'), forget = document.createElement('button');
    go.type = 'button'; go.className = 'btn small grow'; go.textContent = `${names[id] ? `${names[id]} · ` : ''}${all[id].name} · ${id.replace(/(\d{3})(?=\d)/g, '$1 ')}`;
    go.addEventListener('click', () => { $<HTMLInputElement>('id').value = id; $<HTMLInputElement>('password').value = ''; $<HTMLFormElement>('form').requestSubmit(); });
    forget.type = 'button'; forget.className = 'btn small'; forget.textContent = 'Forget';
    forget.addEventListener('click', () => { const a = savedHosts(); delete a[id]; setSaved(a); });
    edit.type = 'button'; edit.className = 'btn small'; edit.textContent = 'Rename';
    edit.addEventListener('click', () => renameRow(li, names[id] ?? '', all[id].name, (name) => { if (name === null) drawSaved(); else rename(id, name); }));
    li.append(go, edit, forget); return li;
  }));
  // Version 0.4 of the app has no names of its own, so it gets yours here.
  app?.saved(ids.map((id) => ({ id, name: (!app.names && names[id]) || all[id].name })));
}
let joining = '';
/** Never leave "Connecting..." on the screen forever. */
let waitTimer = 0;

let link: ReturnType<typeof connect> | null = null, pc: RTCPeerConnection | null = null, ch: RTCDataChannel | null = null, mouseCh: RTCDataChannel | null = null;
let info: SessionInfo | null = null, quality: Quality = 'auto', queued: RTCIceCandidateInit[] = [], ice: RTCIceServer[] = [];
const send = (m: ViewerMessage) => { if (ch?.readyState === 'open') ch.send(JSON.stringify(m)); };
const control = (m: InputEvent) => {
  if (!info?.control) return;
  // Mouse moves take the fast lane when it is open.
  if (m.k === 'm' && mouseCh?.readyState === 'open') mouseCh.send(JSON.stringify(m)); else send(m);
};
function message(t: string, bad = false) { $('message').textContent = t; $('message').classList.toggle('bad', bad); }
function busy(on: boolean) { $<HTMLButtonElement>('go').disabled = on; }

function closed(code: ErrorCode) {
  app?.tunnelEnd?.(); clearTimeout(waitTimer); link = null; pc?.close(); pc = null; ch = null; mouseCh = null; info = null; lastView = ''; meterStop(); $('notice').hidden = true; queued = []; ice = []; held.clear(); detach(); showFiles(false);
  $('files').hidden = true; $('screen').hidden = true; $('detail').textContent = ''; quality = 'auto'; $('quality').textContent = 'Quality: Auto'; stage.classList.remove('control');
  video.srcObject = null;
  if (document.fullscreenElement) void document.exitFullscreen();
  $('session').hidden = true; $('join').hidden = false; document.title = 'LinkMyScreen';
  if (code === 'not-trusted' && joining) { const a = savedHosts(); delete a[joining]; setSaved(a); }
  busy(false); message(TEXT[code] ?? TEXT.protocol, code !== 'ended');
  $<HTMLInputElement>('password').value = '';
}
async function signal(d: any) {
  if (d.sdp?.type === 'offer') {
    const peer = (pc = new RTCPeerConnection({ iceServers: ice }));
    if (location.hostname === '127.0.0.1') (window as any).__lmsPc = peer; // measured by test/bandwidth.mjs
    peer.onicecandidate = (e) => { if (e.candidate) link?.send({ ice: e.candidate.toJSON() }); };
    // Show each picture the moment it arrives, instead of holding a few back to smooth playback.
    peer.ontrack = (e) => { try { (e.receiver as any).jitterBufferTarget = 0; } catch { /* older browsers */ } video.srcObject = e.streams[0] ?? new MediaStream([e.track]); void video.play().catch(() => {}); };
    peer.onconnectionstatechange = () => { if (peer.connectionState === 'failed') link?.close(info ? 'ended' : 'no-route'); };
    peer.ondatachannel = (e) => {
      if (e.channel.label === 'files') return attach(e.channel, () => info?.host ?? 'the other computer');
      if (e.channel.label === 'mouse') { mouseCh = e.channel; return; }
      ch = e.channel;
      ch.onopen = () => { lastView = ''; reportView(); };
      ch.onmessage = (m) => { const i = JSON.parse(String(m.data)); if (i.k === 'info') showInfo(i); else if (i.k === 'notice' && typeof i.t === 'string') showNotice(i.t); else if (i.k === 'net') net = { ...i, line: cleanLine(i.line) }; };
    };
    await peer.setRemoteDescription(d.sdp);
    for (const c of queued.splice(0)) await peer.addIceCandidate(c);
    await peer.setLocalDescription(await peer.createAnswer());
    link?.send({ sdp: { type: 'answer', sdp: peer.localDescription!.sdp } });
  } else if (typeof d.tunnel === 'string') {
    // No direct way was found. Inside the app the picture can go through the meeting point; a web page cannot do that.
    const peer = pc, door = await app?.tunnel?.(joining, d.tunnel);
    if (door && peer && peer === pc) await peer.addIceCandidate(doorCandidate(door));
  } else if (d.ice) pc?.remoteDescription ? await pc.addIceCandidate(d.ice) : queued.push(d.ice);
}
let noticeTimer = 0;
function showNotice(t: string) { $('notice').textContent = t; $('notice').hidden = false; clearTimeout(noticeTimer); noticeTimer = window.setTimeout(() => ($('notice').hidden = true), 8000); }

// Tell the other side how big the picture is shown here, so it never sends more pixels than needed.
let lastView = '', viewTimer = 0;
function reportView() {
  clearTimeout(viewTimer);
  viewTimer = window.setTimeout(() => {
    const r = window.devicePixelRatio || 1, w = Math.round(stage.clientWidth * r), h = Math.round(stage.clientHeight * r);
    if (!w || !h || `${w}x${h}` === lastView) return;
    lastView = `${w}x${h}`; send({ k: 'view', w, h });
  }, 300);
}
window.addEventListener('resize', reportView);
document.addEventListener('fullscreenchange', reportView);

// Speed meter: data per second and delay, from the connection itself.
let meterTimer = 0, meterLast = { bytes: 0, at: 0 }, net: Net | null = null;
/** Green, yellow or red, and the main reason, from the delay, lost data and the other side's report. */
export function judge(rtt: number, net: Net | null): { level: 'good' | 'ok' | 'bad'; short: string; why: string } {
  const ms = Math.round(rtt * 1000), up = net?.up ?? 0, loss = net?.loss ?? 0;
  if (net?.limit === 'cpu') return { level: 'ok', short: 'Their PC is busy', why: 'Their computer is too busy to send the picture faster. Closing heavy apps there helps.' };
  if (up && up < 300e3) return { level: 'bad', short: 'Their internet is slow', why: `Their upload is only about ${(up / 1e6).toFixed(2)} Mbit/s. Try Quality: Low data.` };
  if (loss > 0.08) return { level: 'bad', short: 'Losing data', why: `About ${Math.round(loss * 100)}% of the picture is lost on the way. Weak Wi-Fi on either side is the usual cause.` };
  if (ms > 400) return { level: 'bad', short: `Long delay, ${ms} ms`, why: 'Clicks take a moment to arrive. Your own pointer still moves instantly.' };
  if (up && up < 1e6) return { level: 'ok', short: 'Their internet is limited', why: `Their upload is about ${(up / 1e6).toFixed(1)} Mbit/s, so the picture updates less often. Low data mode helps.` };
  if (loss > 0.02) return { level: 'ok', short: 'Some data lost', why: `About ${Math.round(loss * 100)}% of the picture is lost on the way.` };
  if (ms > 200) return { level: 'ok', short: `Delay ${ms} ms`, why: 'The other computer is far away. That delay is normal across countries.' };
  if (net?.limit === 'bandwidth') return { level: 'ok', short: 'Internet limits picture', why: 'The picture is kept small to fit the internet speed.' };
  return { level: 'good', short: 'Fast', why: `Good connection${ms ? `, ${ms} ms delay` : ''}.` };
}
const paint = (id: string, name: string, l: { level: string; short: string; why: string }) => { const el = $(id); el.className = `netlight ${l.level}`; el.title = l.why; $(`${id}-text`).textContent = name ? `${name}: ${l.short}` : l.short; };
/** Over the internet each side has its own light. On the same network there is only one connection to judge. */
function light(rtt: number, relayed: boolean): string {
  $('light-you').hidden = !info?.remote;
  if (!info?.remote) { paint('light', '', judge(rtt, net)); return ''; }
  const l = lights(mine.read(), net, !!net && !net.line && performance.now() - meterFrom > 15_000);
  paint('light-you', 'You', l.you); paint('light', 'Them', l.them);
  return `${relayed ? ', through our server' : ''}${l.between ? ` · ${l.between}` : ''}`;
}
// This side's own internet: a tiny question to the nearest server every 3 seconds.
let mine = new LineMeter(), lineTimer = 0, meterFrom = 0;
function watchLine() {
  let first = true;
  const ask = async () => {
    const t = performance.now(), ok = await fetch('/logo.svg', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(2800) }).then((r) => r.ok, () => false);
    if (first) { first = false; return; }
    mine.add(ok ? performance.now() - t : null);
  };
  void ask(); lineTimer = window.setInterval(() => void ask(), 3000);
}
function meterStop() {
  clearInterval(meterTimer); clearInterval(lineTimer); meterTimer = 0; mine = new LineMeter(); meterLast = { bytes: 0, at: 0 }; net = null; $('meter').textContent = '';
  for (const id of ['light', 'light-you']) { $(id).className = 'netlight'; $(`${id}-text`).textContent = 'Checking...'; }
}
function meterStart() {
  if (meterTimer) return;
  meterFrom = performance.now(); if (info?.remote) watchLine();
  meterTimer = window.setInterval(async () => {
    if (!pc) return;
    let bytes = 0, rtt = -1, relayed = false; const all = await pc.getStats();
    all.forEach((s) => { if (s.type === 'transport') bytes += s.bytesReceived ?? 0; if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime != null) { rtt = s.currentRoundTripTime; relayed = all.get(s.remoteCandidateId)?.priority === 1; } });
    const more = rtt >= 0 ? light(rtt, relayed) : '', now = performance.now();
    if (meterLast.at) {
      const mbit = ((bytes - meterLast.bytes) * 8) / ((now - meterLast.at) / 1000) / 1e6;
      $('meter').textContent = `· ${mbit < 0.1 ? mbit.toFixed(2) : mbit.toFixed(1)} Mbit/s${rtt >= 0 ? ` · ${Math.round(rtt * 1000)} ms delay${more}` : ''}`;
    }
    meterLast = { bytes, at: now };
  }, 1000);
}

function title() {
  if (!info) return;
  const name = (savedHosts()[joining] && names[joining]) || info.host;
  $('host').textContent = name; $('host').title = info.host; document.title = `${name} - LinkMyScreen`;
}
function showInfo(i: SessionInfo) {
  clearTimeout(waitTimer);
  info = i; meterStart();
  title();
  { const a = savedHosts(); if (a[joining] && a[joining].name !== i.host) { a[joining].name = i.host; setSaved(a); } }
  const hostMac = i.os !== 'win', swap = i.control && isMac !== hostMac;
  $('detail').textContent = `Encrypted, ${i.remote ? 'over the internet' : 'same network'}. ${i.control ? 'You have control' : 'View only'}${swap ? (isMac ? '. Cmd works as Ctrl' : '. Ctrl works as Cmd') : ''}`;
  $('screen').hidden = i.screens < 2; $('screen').textContent = `Screen ${i.current + 1} of ${i.screens}`;
  $('files').hidden = !i.files;
  stage.classList.toggle('control', i.control);
}
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (link) return;
  const id = $<HTMLInputElement>('id').value.replace(/\D/g, '');
  if (id.length !== 9) return message('The ID has 9 numbers.', true);
  const pw = $<HTMLInputElement>('password').value.toLowerCase().replace(/[^a-z0-9]/g, ''), known = savedHosts()[id];
  // Over the internet a password is always needed, unless that computer saved this one.
  if (location.protocol === 'https:' && !pw && !known) return message('Type the password shown on their computer.', true);
  joining = id;
  busy(true); message(known && !pw ? 'Connecting to a saved computer...' : 'Connecting...');
  link = connect(new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?id=${id}`), id, pw, deviceName, {
    waiting: () => message('Waiting for the other person to accept...'),
    accepted: (_c, servers) => { ice = servers; $('join').hidden = true; $('session').hidden = false; $('host').textContent = 'Connecting...'; stage.focus(); clearTimeout(waitTimer); waitTimer = window.setTimeout(() => link?.close(pc ? 'no-route' : 'no-start'), 40_000); },
    signal: (d) => void signal(d).catch(() => link?.close()),
    closed,
    trusted: (host) => { const a = savedHosts(); a[id] = { host, name: info?.host ?? a[id]?.name ?? id }; setSaved(a); },
  }, { device: device(), hostKey: pw ? undefined : known?.host });
});
drawSaved();
app?.names?.((n) => { names = n; drawSaved(); title(); });
// Over the internet a password is always needed.
if (location.protocol === 'https:') $<HTMLInputElement>('password').placeholder = 'Shown on their computer';
$('id').addEventListener('input', () => { const b = $<HTMLInputElement>('id'); b.value = b.value.replace(/\D/g, '').slice(0, 9).replace(/(\d{3})(?=\d)/g, '$1 '); });
function showFiles(on: boolean) {
  $('file-view').hidden = !on; stage.hidden = on;
  $('files').textContent = on ? 'Back to screen' : 'Files'; $('files').setAttribute('aria-pressed', String(on));
  $('full').hidden = on; $('quality').hidden = on;
  if (!on && info) { stage.focus(); reportView(); }
}
$('files').addEventListener('click', () => showFiles(!!$('file-view').hidden));
// A file dropped anywhere must not replace this page, which would end the session.
window.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); });
window.addEventListener('dragleave', () => $('drop').classList.remove('over'));
window.addEventListener('drop', (e) => {
  e.preventDefault(); $('drop').classList.remove('over');
  if (!info?.files || !e.dataTransfer) return;
  const entries = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
  const good = entries.filter((i) => !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile()).filter((f): f is File => !!f);
  showFiles(true); addFiles(good, entries.length - good.length);
});
$('end').addEventListener('click', () => link?.close());
$('full').addEventListener('click', () => void stage.requestFullscreen().then(() => stage.focus()));
const QUALITY_NAME: Record<Quality, string> = { auto: 'Auto', sharp: 'Sharp', fast: 'Low data' };
$('quality').addEventListener('click', () => { quality = quality === 'auto' ? 'fast' : quality === 'fast' ? 'sharp' : 'auto'; send({ k: 'quality', q: quality }); $('quality').textContent = 'Quality: ' + QUALITY_NAME[quality]; stage.focus(); });
$('screen').addEventListener('click', () => { if (info) send({ k: 'screen', i: (info.current + 1) % info.screens }); stage.focus(); });

// Mouse. The picture is centred inside the video box, so black edges must not count as screen.
function spot(e: MouseEvent) {
  const r = video.getBoundingClientRect(), s = Math.min(r.width / video.videoWidth, r.height / video.videoHeight);
  const w = video.videoWidth * s, h = video.videoHeight * s;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
}
let move: { x: number; y: number } | null = null, frame = 0;
const pressed = new Set<number>();
function flush() { frame = 0; if (move) { control({ k: 'm', x: move.x, y: move.y }); move = null; } }
// Moves and releases are watched on the whole window, so a drag that leaves the picture still ends properly.
window.addEventListener('mousemove', (e) => {
  const p = spot(e); if (!p || (!pressed.size && (!p.inside || !stage.contains(e.target as Node)))) return;
  move = p; frame ||= requestAnimationFrame(flush);
});
stage.addEventListener('mousedown', (e) => {
  const p = spot(e); if (!p?.inside || e.button > 2) return;
  e.preventDefault(); stage.focus(); flush(); pressed.add(e.button);
  control({ k: 'd', b: e.button as 0, x: p.x, y: p.y });
});
window.addEventListener('mouseup', (e) => {
  if (!pressed.delete(e.button)) return;
  const p = spot(e); flush(); if (p) control({ k: 'u', b: e.button as 0, x: p.x, y: p.y });
});
stage.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('wheel', (e) => { e.preventDefault(); const f = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1; control({ k: 'w', dx: e.deltaX * f, dy: e.deltaY * f }); }, { passive: false });

// Keyboard. Between a Mac and Windows, Ctrl and Cmd swap places, so Ctrl+C and Ctrl+V work as people expect.
const held = new Set<string>();
const SWAP: Record<string, string> = { ControlLeft: 'MetaLeft', ControlRight: 'MetaRight', MetaLeft: 'ControlLeft', MetaRight: 'ControlRight' };
const code = (e: KeyboardEvent) => (isMac === (info?.os !== 'win') ? e.code : SWAP[e.code] ?? e.code);
stage.addEventListener('keydown', (e) => { if (!info?.control) return; e.preventDefault(); const c = code(e); held.add(c); control({ k: 'key', c, down: true }); });
stage.addEventListener('keyup', (e) => {
  if (!info?.control) return;
  e.preventDefault(); const c = code(e);
  // Mac browsers never report letting go of a key while Cmd is held, so let go of them all with Cmd.
  if (isMac && e.code.startsWith('Meta')) for (const k of [...held]) if (!/^(Shift|Alt|Control|Meta)/.test(k)) { held.delete(k); control({ k: 'key', c: k, down: false }); }
  held.delete(c); control({ k: 'key', c, down: false });
});
const letGo = () => { held.clear(); pressed.clear(); control({ k: 'release' }); };
stage.addEventListener('blur', letGo);
window.addEventListener('blur', letGo);
