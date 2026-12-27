// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Moves the mouse and presses keys, in a process of its own.
// It must not run in the app's main process: on Windows, holding down a title bar button (minimize, maximize, close)
// or dragging a window keeps the main process waiting until the button is let go. If that same process also had to
// send the "let go", it would wait for itself forever and the mouse would be stuck.
import { InputHelper, KEYS, toCommand, type Bounds } from './input';
import { WIN_KEYS, WinInput, loadWindows } from './wininput';

export interface StartInput { t: 'start'; bounds: Bounds; win: boolean; helper: string; dry: boolean }
type FromMain = StartInput | { t: 'bounds'; bounds: Bounds } | { t: 'stop' };
interface Port { on(name: 'message', fn: (e: { data: any; ports: Port[] }) => void): void; on(name: 'close', fn: () => void): void; postMessage(m: unknown): void; start(): void }
const main = (process as unknown as { parentPort: Port }).parentPort;

let bounds: Bounds | null = null;
let input: { start(): void; send(c: string): void; stop(): void } | null = null;
let win = false;

function stop() {
  if (!input) return;
  input.stop(); // lets go of every held key and button
  input = null;
  // The Mac helper finishes by itself once its pipe is closed; the wait only lets its last lines through.
  if (win) process.exit(0); else setTimeout(() => process.exit(0), 300);
}
main.on('message', (e) => {
  const m = e.data as FromMain;
  if (m.t === 'stop') return stop();
  if (m.t === 'bounds') { bounds = m.bounds; return; }
  if (m.t !== 'start' || input) return;
  win = m.win; bounds = m.bounds;
  // On Windows the bounds are already in real pixels.
  input = win
    ? new WinInput(m.dry ? null : loadWindows(), (x, y) => ({ x, y }), () => main.postMessage({ t: 'blocked' }))
    : new InputHelper(m.helper, m.dry ? ['--dry'] : [], m.dry ? (line) => main.postMessage({ t: 'log', line }) : undefined);
  input.start();
  // The window that receives the other person's input talks to this process directly.
  const viewer = e.ports[0];
  viewer.on('message', (x) => {
    if (!input || !bounds) return;
    const c = toCommand(x.data, bounds, win ? WIN_KEYS : KEYS);
    if (c) input.send(c);
  });
  viewer.on('close', stop);
  viewer.start();
});
