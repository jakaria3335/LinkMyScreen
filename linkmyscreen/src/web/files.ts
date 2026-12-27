// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// The Files screen: sends files to the other computer and saves files from it.
import { CHUNK, WINDOW, type FileEvent, type FileItem, type FileRequest } from '../shared/protocol';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Mine { file: File; state: 'ready' | 'sending' | 'sent' | 'failed' }
interface Up { id: number; mine: Mine; at: number; unacked: number; pumping: boolean; started: boolean }
interface Down { id: number; name: string; size: number; done: number; unacked: number; parts: BlobPart[]; loose: number; started: boolean }
let ch: RTCDataChannel | null = null, host = () => '';
let mine: Mine[] = [], path: string[] = [], items: FileItem[] = [], chosen = '', next = 1;
let up: Up | null = null, down: Down | null = null, sendingAll = false, target: string[] = [];

const ask = (r: FileRequest) => { if (ch?.readyState === 'open') ch.send(JSON.stringify(r)); };
const list = (p = path) => ask({ k: 'list', path: p });
function say(text: string, bad = false) { $('file-message').textContent = text; $('file-message').classList.toggle('bad', bad); }
function size(n: number) { for (const [u, d] of [['GB', 1e9], ['MB', 1e6], ['KB', 1e3]] as const) if (n >= d) return `${(n / d).toFixed(n / d < 10 ? 1 : 0)} ${u}`; return `${n} B`; }

const FOLDER = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', FILE = 'M6 3h8l4 4v14H6zM14 3v4h4';
function row(tag: 'button' | 'div', icon: string, name: string, right: string) {
  const li = document.createElement('li'), el = document.createElement(tag), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', icon); svg.append(p);
  const n = document.createElement('span'), r = document.createElement('span');
  n.className = 'name'; n.textContent = name; n.title = name; r.className = 'size'; r.textContent = right;
  if (tag === 'div') el.className = 'line';
  el.append(svg, n, r); li.append(el);
  return { li, el };
}
function draw() {
  const busy = !!(up || down);
  $('mine').replaceChildren(...mine.map((m) => row('div', FILE, m.file.name, { ready: size(m.file.size), sending: 'Sending', sent: 'Sent', failed: 'Not sent' }[m.state]).li));
  const rows = items.map((i) => {
    const { li, el } = row('button', i.dir ? FOLDER : FILE, i.name, i.dir ? 'Folder' : size(i.size));
    if (!i.dir) el.setAttribute('aria-pressed', String(i.name === chosen));
    el.addEventListener('click', () => { if (i.dir) list([...path, i.name]); else { chosen = chosen === i.name ? '' : i.name; draw(); } });
    return li;
  });
  if (path.length) { const { li, el } = row('button', FOLDER, 'Back', ''); el.addEventListener('click', () => list(path.slice(0, -1))); rows.unshift(li); }
  if (!items.length) rows.push(row('div', FOLDER, 'This folder is empty', '').li);
  $('theirs').replaceChildren(...rows);
  $('their-name').textContent = host();
  $('send').textContent = `Send to ${host()}`;
  $<HTMLButtonElement>('send').disabled = busy || !mine.some((m) => m.state === 'ready' || m.state === 'failed');
  $<HTMLButtonElement>('save').disabled = busy || !chosen;
  $('moving').hidden = !busy;
  progress();
}
function progress() {
  const [name, done, all] = up ? [up.mine.file.name, up.at - up.unacked, up.mine.file.size] : down ? [down.name, down.done, down.size] : ['', 0, 0];
  $('moving-name').textContent = name; $('amount').textContent = `${size(done)} of ${size(all)}`;
  $<HTMLProgressElement>('progress').value = all ? done / all : 0;
}

export function attach(channel: RTCDataChannel, hostName: () => string) {
  ch = channel; host = hostName; ch.binaryType = 'arraybuffer';
  ch.onopen = () => list([]);
  if (ch.readyState === 'open') list([]);
  ch.onmessage = (e) => { if (typeof e.data === 'string') event(JSON.parse(e.data)); else piece(e.data); };
}
export function detach() {
  ch = null; up = null; down = null; mine = []; items = []; path = []; chosen = ''; sendingAll = false;
  say(''); draw();
}
export function addFiles(files: File[], folders = 0) {
  mine = mine.filter((m) => m.state !== 'sent').concat(files.map((file) => ({ file, state: 'ready' as const })));
  say(folders ? 'Folders cannot be sent. Zip the folder first, then send the zip file.' : ''); draw();
}

function sendNext() {
  const m = mine.find((x) => x.state === 'ready');
  if (!m || !sendingAll) { sendingAll = false; up = null; list(); return draw(); }
  m.state = 'sending';
  up = { id: next++, mine: m, at: 0, unacked: 0, pumping: false, started: false };
  ask({ k: 'put', id: up.id, path: target, name: m.file.name, size: m.file.size });
  draw();
}
async function pump(u: Up) {
  if (u.pumping || !u.started) return;
  u.pumping = true;
  try {
    while (up === u && u.at < u.mine.file.size && u.unacked < WINDOW) {
      const block = await u.mine.file.slice(u.at, u.at + CHUNK * 8).arrayBuffer();
      if (up !== u || ch?.readyState !== 'open') return;
      if (!block.byteLength) throw new Error('empty');
      for (let i = 0; i < block.byteLength; i += CHUNK) ch.send(block.slice(i, i + CHUNK));
      u.at += block.byteLength; u.unacked += block.byteLength;
    }
  } catch {
    if (up === u) { ask({ k: 'cancel', id: u.id }); failed(u, 'That file could not be read. Choose it again.'); }
  } finally { u.pumping = false; }
}
function failed(u: Up, text: string) { u.mine.state = 'failed'; up = null; sendingAll = false; say(`${u.mine.file.name}: ${text}`, true); list(); draw(); }

function event(e: FileEvent) {
  if (e.k === 'list') {
    path = e.path; items = e.items; chosen = items.some((i) => !i.dir && i.name === chosen) ? chosen : '';
    $('their-path').textContent = [e.folder, ...path].join(' / ') + (e.more ? ' (first 1000 items)' : '');
    return draw();
  }
  if (e.k === 'error') {
    if (up?.id === e.id) return failed(up, e.message);
    if (down?.id === e.id) down = null;
    say(e.message, true); return draw();
  }
  if (up?.id === e.id) {
    if (e.k === 'ready') { up.started = true; void pump(up); }
    if (e.k === 'ack') { up.unacked -= e.n; progress(); void pump(up); }
    if (e.k === 'saved') { up.mine.state = 'sent'; say(`Sent. Saved there as ${e.name}`); sendNext(); }
  } else if (down?.id === e.id && e.k === 'file') {
    down.started = true; down.size = e.size; down.name = e.name;
    if (!e.size) finish(down); else progress();
  }
}
function piece(data: ArrayBuffer) {
  const d = down; if (!d?.started) return; // Left over from a cancelled file.
  d.parts.push(data); d.done += data.byteLength; d.unacked += data.byteLength; d.loose += data.byteLength;
  // Hand finished parts to the browser, which can keep them on disk instead of in memory.
  if (d.loose >= 32e6) { d.parts = [new Blob(d.parts)]; d.loose = 0; }
  if (d.unacked >= WINDOW / 8 || d.done >= d.size) { ask({ k: 'ack', id: d.id, n: d.unacked }); d.unacked = 0; progress(); }
  if (d.done >= d.size) finish(d);
}
function finish(d: Down) {
  down = null;
  const url = URL.createObjectURL(new Blob(d.parts, { type: 'application/octet-stream' })), a = document.createElement('a');
  a.href = url; a.download = d.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say(`Saved ${d.name} to your Downloads folder`); draw();
}

$('choose').addEventListener('click', () => $('pick').click());
$('pick').addEventListener('change', () => { const p = $<HTMLInputElement>('pick'); addFiles([...(p.files ?? [])]); p.value = ''; });
$('send').addEventListener('click', () => {
  if (up || down) return;
  for (const m of mine) if (m.state === 'failed') m.state = 'ready';
  say(''); target = path; sendingAll = true; sendNext();
});
$('save').addEventListener('click', () => {
  if (up || down || !chosen) return;
  down = { id: next++, name: chosen, size: items.find((i) => i.name === chosen)?.size ?? 0, done: 0, unacked: 0, parts: [], loose: 0, started: false };
  say(''); ask({ k: 'get', id: down.id, path, name: chosen }); draw();
});
$('refresh').addEventListener('click', () => list());
$('cancel').addEventListener('click', () => {
  if (up) { ask({ k: 'cancel', id: up.id }); failed(up, 'Cancelled.'); }
  else if (down) { ask({ k: 'cancel', id: down.id }); down = null; say('Cancelled.'); draw(); }
});
