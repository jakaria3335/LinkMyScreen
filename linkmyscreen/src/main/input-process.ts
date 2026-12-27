// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Starts and stops the process that moves the mouse (input-worker.ts), one per session with control.
import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import type { Bounds } from './input';
import type { StartInput } from './input-worker';

export class InputProcess {
  private child: UtilityProcess | null = null;
  private tries = 0;
  private args: Omit<StartInput, 't' | 'bounds'>;
  constructor(private file: string, args: Omit<StartInput, 't' | 'bounds'>, private on: { blocked(): void; log(line: string): void }) { this.args = args; }
  get running() { return !!this.child; }
  start(to: WebContents, bounds: Bounds) { this.tries = 0; this.launch(to, bounds); }
  private launch(to: WebContents, bounds: Bounds) {
    if (this.child) return;
    const child = (this.child = utilityProcess.fork(this.file, [], { serviceName: 'LinkMyScreen input', stdio: 'ignore' }));
    let at = bounds;
    this.move = (b) => { at = b; child.postMessage({ t: 'bounds', bounds: b }); };
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage({ t: 'start', bounds, ...this.args } satisfies StartInput, [port1]);
    to.postMessage('input-port', null, [port2]);
    child.on('message', (m) => { if (m?.t === 'blocked') this.on.blocked(); else if (m?.t === 'log') this.on.log(String(m.line)); });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      // It stopped by itself during a session: start it again, but never in an endless loop.
      if (this.tries++ < 3 && !to.isDestroyed()) this.launch(to, at);
    });
  }
  /** The part of the desktop that is shared, after switching screens. */
  move: (b: Bounds) => void = () => {};
  /** Lets go of every held key and button. Resolves when that is done. */
  stop(): Promise<void> {
    const child = this.child;
    this.child = null; this.move = () => {};
    if (!child) return Promise.resolve();
    return new Promise((done) => {
      const t = setTimeout(() => { child.kill(); done(); }, 1500);
      child.once('exit', () => { clearTimeout(t); done(); });
      child.postMessage({ t: 'stop' });
    });
  }
}
