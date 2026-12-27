// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// File transfer on this Mac's side. The other person only ever sees one folder, chosen by the owner.
import { constants, promises as fs, type Dirent } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { CHUNK, WINDOW, type FileEvent, type FileItem, type FileRequest } from '../shared/protocol';

const MAX_QUEUED = WINDOW * 3, MAX_WAITING = 2000, MAX_ITEMS = 1000, KEEP_FREE = 500e6;
class Refused extends Error {}

/** One plain visible name: never a path, a hidden file or "..". */
export function plainName(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= 255 && !v.startsWith('.') && !/[/\\\0-\x1f\x7f]/.test(v);
}
/** Turns a name from the other computer into one that is safe to save. */
export function safeName(v: unknown): string {
  let n = String(v ?? '').replace(/[/\\:<>"|?*\0-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').trim().replace(/^\.+/, '');
  const ext = path.extname(n).slice(0, 20);
  let base = n.slice(0, n.length - path.extname(n).length);
  while (Buffer.byteLength(base) > 180) base = [...base].slice(0, -1).join('');
  n = (base + ext).replace(/[. ]+$/, ''); // Windows drops these, which would change the name after it was checked.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`; // device names on Windows
  return n || 'file';
}

interface Put { id: number; handle: fs.FileHandle; temp: string; dir: string; name: string; size: number; done: number; unacked: number }
interface Get { id: number; handle: fs.FileHandle; name: string; size: number; done: number; unacked: number }

export class FileShare {
  private put: Put | null = null;
  private get: Get | null = null;
  private queue: Promise<void> = Promise.resolve();
  private waiting = 0;
  private queued = 0;
  private closed = false;

  constructor(private root: string, private send: (m: string | Uint8Array) => void, private note: (text: string) => void = () => {}, private mark = quarantine) {}

  /** Takes messages in the order they arrive. */
  message(m: string | Uint8Array) {
    if (this.closed) return;
    this.waiting++; this.queued += m.length;
    if (this.waiting > MAX_WAITING || this.queued > MAX_QUEUED) { void this.close(); return; }
    this.queue = this.queue.then(async () => {
      if (!this.closed) await (typeof m === 'string' ? this.request(m) : this.data(m));
    }).catch(() => {}).finally(() => { this.waiting--; this.queued -= m.length; });
  }
  /** Ends everything and removes a half-received file. */
  close(): Promise<void> {
    this.closed = true;
    return (this.queue = this.queue.then(() => this.stop()).catch(() => {}));
  }

  private say(e: FileEvent) { if (!this.closed) this.send(JSON.stringify(e)); }
  private async stop() {
    const { put, get } = this; this.put = null; this.get = null;
    await get?.handle.close().catch(() => {});
    if (put) { await put.handle.close().catch(() => {}); await fs.unlink(put.temp).catch(() => {}); }
    if (put || get) this.note('');
  }
  private async folder(segments: unknown): Promise<string> {
    if (!Array.isArray(segments) || segments.length > 30 || !segments.every(plainName)) throw new Refused('That folder cannot be opened.');
    const root = await fs.realpath(this.root), dir = await fs.realpath(path.join(root, ...segments));
    if (dir !== root && !dir.startsWith(root + path.sep)) throw new Refused('That folder is outside the shared folder.');
    return dir;
  }

  private async request(text: string) {
    let r: FileRequest;
    try { r = JSON.parse(text); } catch { return; }
    if (!r || typeof r !== 'object') return;
    const id = 'id' in r && Number.isSafeInteger(r.id) ? r.id : 0;
    try {
      if (r.k === 'list') await this.list(r.path);
      else if (r.k === 'put') await this.begin(id, r);
      else if (r.k === 'get') await this.open(id, r);
      else if (r.k === 'ack') { if (this.get?.id === id && Number.isSafeInteger(r.n) && r.n > 0 && r.n <= this.get.unacked) { this.get.unacked -= r.n; await this.pump(); } }
      else if (r.k === 'cancel') { if (this.put?.id === id || this.get?.id === id) await this.stop(); }
    } catch (e) {
      if (r.k !== 'list') await this.stop();
      this.say({ k: 'error', id, message: e instanceof Refused ? e.message : explain(e) });
    }
  }
  private async list(segments: unknown) {
    const dir = await this.folder(segments);
    const found = (await fs.readdir(dir, { withFileTypes: true })).filter((d: Dirent) => plainName(d.name) && (d.isFile() || d.isDirectory()));
    const items: FileItem[] = [];
    for (const d of found.slice(0, MAX_ITEMS)) {
      const size = d.isFile() ? await fs.lstat(path.join(dir, d.name)).then((s) => s.size, () => -1) : 0;
      if (size >= 0) items.push({ name: d.name, dir: d.isDirectory(), size });
    }
    items.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
    this.say({ k: 'list', folder: path.basename(this.root), path: segments as string[], items, more: found.length > MAX_ITEMS });
  }

  // Receiving
  private async begin(id: number, r: { name: unknown; size: unknown; path: unknown }) {
    if (this.put || this.get) throw new Refused('Another file is still moving.');
    if (typeof r.size !== 'number' || !Number.isSafeInteger(r.size) || r.size < 0) throw new Refused('That file cannot be sent.');
    const dir = await this.folder(r.path);
    const disk = await fs.statfs(dir);
    if (r.size > disk.bavail * disk.bsize - KEEP_FREE) throw new Refused('Not enough free space on the other computer.');
    const temp = path.join(dir, `.linkmyscreen-${process.pid}-${Date.now()}-${id}.part`);
    const handle = await fs.open(temp, 'wx', 0o600);
    this.put = { id, handle, temp, dir, name: safeName(r.name), size: r.size, done: 0, unacked: 0 };
    this.note(`Receiving ${this.put.name}`);
    this.say({ k: 'ready', id });
    if (r.size === 0) await this.finish(this.put);
  }
  private async data(bytes: Uint8Array) {
    const p = this.put; if (!p) return; // Left over from a cancelled file.
    try {
      if (p.done + bytes.length > p.size) throw new Refused('The file did not arrive correctly. Try again.');
      let at = 0;
      while (at < bytes.length) at += (await p.handle.write(bytes, at, bytes.length - at)).bytesWritten;
      p.done += bytes.length; p.unacked += bytes.length;
      if (p.unacked >= WINDOW / 8 || p.done === p.size) { this.say({ k: 'ack', id: p.id, n: p.unacked }); p.unacked = 0; }
      if (p.done === p.size) await this.finish(p);
    } catch (e) {
      await this.stop();
      this.say({ k: 'error', id: p.id, message: e instanceof Refused ? e.message : explain(e) });
    }
  }
  private async finish(p: Put) {
    await p.handle.chmod(0o644);
    await p.handle.sync();
    await p.handle.close();
    await this.mark(p.temp); // The system then warns before opening anything harmful, as with a web download.
    const ext = path.extname(p.name), base = p.name.slice(0, p.name.length - ext.length);
    for (let n = 1; ; n++) {
      const name = n === 1 ? p.name : `${base} (${n})${ext}`, target = path.join(p.dir, name);
      // Claim the name first, so an existing file is never replaced.
      try { await (await fs.open(target, 'wx')).close(); } catch (e: any) { if (e.code === 'EEXIST' && n < 1000) continue; throw e; }
      await fs.rename(p.temp, target);
      this.put = null; this.note('');
      this.say({ k: 'saved', id: p.id, name });
      return;
    }
  }

  // Sending
  private async open(id: number, r: { name: unknown; path: unknown }) {
    if (this.put || this.get) throw new Refused('Another file is still moving.');
    if (!plainName(r.name)) throw new Refused('That file cannot be opened.');
    const file = path.join(await this.folder(r.path), r.name);
    if (!(await fs.lstat(file)).isFile()) throw new Refused('That file cannot be opened.');
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    this.get = { id, handle, name: r.name, size: (await handle.stat()).size, done: 0, unacked: 0 };
    this.note(`Sending ${r.name}`);
    this.say({ k: 'file', id, name: r.name, size: this.get.size });
    await this.pump();
  }
  private async pump() {
    const g = this.get; if (!g) return;
    while (!this.closed && g.done < g.size && g.unacked < WINDOW) {
      const buffer = new Uint8Array(Math.min(CHUNK, g.size - g.done));
      const { bytesRead } = await g.handle.read(buffer, 0, buffer.length, g.done);
      if (!bytesRead) throw new Refused('The file changed while it was being sent. Try again.');
      this.send(bytesRead === buffer.length ? buffer : buffer.slice(0, bytesRead));
      g.done += bytesRead; g.unacked += bytesRead;
    }
    if (g.done >= g.size && (g.unacked === 0 || g.size === 0)) await this.stop();
  }
}

function explain(e: any): string {
  if (e?.code === 'ENOSPC') return 'The other computer is full.';
  if (e?.code === 'ENOENT') return 'That file or folder is not there any more.';
  if (e?.code === 'EPERM' || e?.code === 'EACCES') return 'The other computer does not allow access to that file or folder.';
  return 'The file could not be moved. Try again.';
}
function quarantine(file: string): Promise<void> {
  // A disk that cannot hold the mark (FAT, exFAT) still gets the file.
  if (process.platform === 'win32') return fs.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
  if (process.platform !== 'darwin') return Promise.resolve();
  const value = `0083;${Math.floor(Date.now() / 1000).toString(16)};LinkMyScreen;`;
  return new Promise((done, fail) => execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, file], (e) => (e ? fail(e) : done())));
}
