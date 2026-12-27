// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Finds, checks and installs new versions.
// Every update is signed with a key that only the maker of LinkMyScreen has. A file that was changed on the way,
// or put on the download page by someone else, is refused.
import { ed25519 } from '@noble/curves/ed25519.js';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

export interface UpdateFile { name: string; size: number; sha256: string }
export interface Release { version: string; notes: string[]; files: Record<string, UpdateFile> }
const DOMAIN = 'LinkMyScreen-update-v1\n';
const MAX_SIZE = 600 * 1024 * 1024;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const run = promisify(execFile);
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));

/** True when version a comes after version b. */
export function newer(a: string, b: string): boolean {
  if (!VERSION.test(a) || !VERSION.test(b)) return false;
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
export function signRelease(r: Release, secret: string): string {
  const body = JSON.stringify(r);
  return JSON.stringify({ body, sig: Buffer.from(ed25519.sign(new TextEncoder().encode(DOMAIN + body), bytes(secret))).toString('hex') });
}
/** Reads latest.json. Anything not signed by the right key, or not well formed, gives null. */
export function readRelease(text: string, key: string): Release | null {
  try {
    const { body, sig } = JSON.parse(text);
    if (typeof body !== 'string' || !/^[0-9a-f]{128}$/.test(sig) || !/^[0-9a-f]{64}$/.test(key)) return null;
    if (!ed25519.verify(bytes(sig), new TextEncoder().encode(DOMAIN + body), bytes(key), { zip215: false })) return null;
    const r = JSON.parse(body);
    if (!VERSION.test(r.version) || !r.files || typeof r.files !== 'object') return null;
    const files: Record<string, UpdateFile> = {};
    for (const [os, f] of Object.entries<any>(r.files)) {
      if (!/^[\w.-]{1,80}$/.test(f?.name) || f.name.startsWith('.') || !Number.isInteger(f.size) || f.size < 1 || f.size > MAX_SIZE || !/^[0-9a-f]{64}$/.test(f.sha256)) return null;
      files[os] = { name: f.name, size: f.size, sha256: f.sha256 };
    }
    return { version: r.version, notes: (Array.isArray(r.notes) ? r.notes : []).slice(0, 12).map((n: unknown) => String(n).slice(0, 200)), files };
  } catch { return null; }
}

export interface UpdateState { state: 'available' | 'downloading' | 'installing' | 'failed'; version: string; notes: string[]; percent: number; message: string }
export interface UpdaterDeps {
  /** The releases page, without a slash at the end. */
  base: string; key: string; version: string; folder: string; exe: string; pid: number;
  os: 'win' | 'mac' | 'other';
  fetch(url: string, init?: RequestInit): Promise<Response>;
  changed(): void; found(version: string): void; quit(): void; openPage(url: string): void;
}
export class Updater {
  state: UpdateState | null = null;
  private release: Release | null = null;
  private busy = false;
  constructor(private d: UpdaterDeps) {}
  private set(s: Partial<UpdateState>) { if (this.state) { this.state = { ...this.state, ...s }; this.d.changed(); } }
  /** Looks for a newer version. Returns 'new', 'latest', or 'failed' when the page cannot be reached. */
  async check(): Promise<'new' | 'latest' | 'failed'> {
    if (this.busy) return 'new';
    let text: string;
    try {
      const r = await this.d.fetch(`${this.d.base}/latest/download/latest.json`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (r.status === 404) return 'latest';
      if (!r.ok) return 'failed';
      text = await r.text();
    } catch { return 'failed'; }
    const release = text.length < 100_000 ? readRelease(text, this.d.key) : null;
    if (!release) return 'failed';
    if (this.busy) return 'new';
    if (!newer(release.version, this.d.version) || !release.files[this.d.os]) return 'latest';
    const first = this.release?.version !== release.version;
    this.release = release;
    if (first || !this.state) {
      this.state = { state: 'available', version: release.version, notes: release.notes, percent: 0, message: '' };
      this.d.changed();
      if (first) this.d.found(release.version);
    }
    return 'new';
  }
  /** Downloads the new version, checks it, and swaps the app. */
  async install() {
    const r = this.release, f = r?.files[this.d.os];
    if (!r || !f || this.busy) return;
    this.busy = true;
    this.set({ state: 'downloading', percent: 0, message: '' });
    try {
      const file = await this.download(r, f);
      this.set({ state: 'installing', percent: 100 });
      if (this.d.os === 'win') this.installWindows(file); else await this.installMac(file);
      this.d.quit();
    } catch (e) {
      this.busy = false;
      this.set({ state: 'failed', message: e instanceof UpdateError ? e.message : 'The update did not finish. Check the internet connection and try again.' });
      if (e instanceof UpdateError && e.page) this.d.openPage(this.d.base.replace(/\/releases$/, ''));
    }
  }
  private async download(r: Release, f: UpdateFile): Promise<string> {
    rmSync(this.d.folder, { recursive: true, force: true }); // left over from an earlier update
    mkdirSync(this.d.folder, { recursive: true, mode: 0o700 });
    const res = await this.d.fetch(`${this.d.base}/download/v${r.version}/${f.name}`, { cache: 'no-store' });
    if (!res.ok || !res.body) throw new Error('download');
    const to = path.join(this.d.folder, f.name), out = createWriteStream(to, { mode: 0o700 }), hash = createHash('sha256');
    let got = 0, shown = 0;
    const failed = new Promise<never>((_ok, no) => out.once('error', no)); failed.catch(() => {});
    const reader = res.body.getReader();
    try {
      for (;;) {
        // A connection that goes quiet for a minute counts as lost.
        let t: NodeJS.Timeout | undefined;
        const quiet = new Promise<never>((_ok, no) => { t = setTimeout(() => no(new Error('quiet')), 60_000); });
        const { done, value } = await Promise.race([reader.read(), quiet, failed]).finally(() => clearTimeout(t));
        if (done) break;
        got += value.length;
        if (got > f.size) throw new UpdateError('The download is not the right file, so it was not installed.');
        hash.update(value);
        if (!out.write(value)) await Promise.race([new Promise<void>((ok) => out.once('drain', () => ok())), failed]);
        const percent = Math.floor((got / f.size) * 100);
        if (percent !== shown) { shown = percent; this.set({ percent }); }
      }
      await Promise.race([new Promise<void>((ok) => out.end(() => ok())), failed]);
    } catch (e) { void reader.cancel().catch(() => {}); out.destroy(); throw e; }
    if (got !== f.size) throw new Error('short');
    if (hash.digest('hex') !== f.sha256) throw new UpdateError('The download is not the right file, so it was not installed.');
    return to;
  }
  private installWindows(file: string) {
    // The normal installer, without its pages. It waits for this app to close, replaces it and opens it again.
    spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  }
  private async installMac(dmg: string) {
    const app = this.d.exe.replace(/\/Contents\/MacOS\/[^/]+$/, ''), parent = path.dirname(app);
    const manual = () => new UpdateError('This copy cannot replace itself. The download page is opening: drag the new version to Applications.', true);
    if (!app.endsWith('.app') || app.startsWith('/Volumes/') && existsSync(path.join(parent, 'Applications')) || app.includes('/AppTranslocation/')) throw manual();
    try { accessSync(parent, constants.W_OK); accessSync(app, constants.W_OK); } catch { throw manual(); }
    const mount = path.join(this.d.folder, 'disk'); mkdirSync(mount);
    // Next to the app, so the swap is a quick rename on the same disk.
    const stage = mkdtempSync(path.join(parent, '.LinkMyScreen-update-'));
    try {
      await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg]);
      try {
        const name = readdirSync(mount).find((n) => n.endsWith('.app'));
        if (!name) throw new Error('empty');
        await run('/usr/bin/ditto', [path.join(mount, name), path.join(stage, 'new.app')]);
      } finally { await run('/usr/bin/hdiutil', ['detach', mount, '-force']).catch(() => {}); }
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path.join(stage, 'new.app')]);
    } catch (e) { rmSync(stage, { recursive: true, force: true }); throw e; }
    // Waits for this app to close, swaps the two, and puts the old one back if that fails.
    const script = 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done\nif mv "$2" "$3/old.app"; then mv "$3/new.app" "$2" || mv "$3/old.app" "$2"; fi\n[ -d "$2" ] && rm -rf "$3"\nopen "$2"';
    spawn('/bin/sh', ['-c', script, 'update', String(this.d.pid), app, stage], { detached: true, stdio: 'ignore' }).unref();
  }
}
/** A problem worth explaining. page: open the download page instead. */
class UpdateError extends Error { constructor(message: string, readonly page = false) { super(message); } }
