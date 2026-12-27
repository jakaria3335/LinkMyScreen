// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Remembers crashes across restarts, and keeps a small log to find out why something went wrong on a computer far away.
// The log holds no passwords, IDs, addresses, file names or anything typed.
import { appendFileSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class Health {
  /** Safe picture mode: no graphics card, the oldest and simplest video format. Lasts until a new version is installed. */
  readonly safe: boolean;
  readonly logFile: string;
  private stateFile: string; private marker: string; private next: boolean;
  constructor(folder: string, private version: string) {
    this.logFile = path.join(folder, 'log.txt'); this.stateFile = path.join(folder, 'health.json'); this.marker = path.join(folder, 'in-session');
    let s: any = {};
    try { s = JSON.parse(readFileSync(this.stateFile, 'utf8')); } catch { /* first start */ }
    let safe = s?.version === version && s.safe === true;
    try { if (statSync(this.logFile).size > 500_000) renameSync(this.logFile, this.logFile + '.old'); } catch { /* no log yet */ }
    let died = false;
    try { died = readFileSync(this.marker, 'utf8') === version; unlinkSync(this.marker); } catch { /* the last session ended normally */ }
    if (died) { this.log('the app stopped during the last session without closing'); safe = true; }
    this.safe = this.next = safe;
    if (died) this.save();
    this.log(`started ${version}${safe ? ' in safe picture mode' : ''}`);
  }
  private save() { try { writeFileSync(this.stateFile, JSON.stringify({ version: this.version, safe: this.next })); } catch { /* read-only disk */ } }
  log(line: string) { try { appendFileSync(this.logFile, `${new Date().toISOString()} ${line.replaceAll(os.homedir(), '~').replace(/[\r\n]+/g, ' ').slice(0, 500)}\n`); } catch { /* never in the way */ } }
  /** Use safe picture mode from the next start. */
  safeNext() { this.next = true; this.save(); }
  sessionStarted() { try { writeFileSync(this.marker, this.version); } catch { /* only a hint */ } }
  sessionEnded() { try { unlinkSync(this.marker); } catch { /* already gone */ } }
}
