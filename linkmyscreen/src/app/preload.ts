// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import { contextBridge, ipcRenderer } from 'electron';
const SEND = ['ready', 'renew', 'copy', 'answer', 'end', 'signal', 'screen', 'permission', 'restart', 'files', 'choose-folder', 'open-folder', 'connect', 'bar-mini', 'forget', 'rename', 'update', 'check-update', 'log', 'open-log', 'tunnel', 'tunnel-stats', 'tunnel-freeze', 'link', 'test-menu'];
const RECEIVE = ['state', 'signal', 'start', 'stop', 'files', 'moving', 'notice', 'door', 'open', 'line'];
// Mouse and keyboard skip the main process: it can be busy with one of its own windows, and must never block a "let go".
let input: MessagePort | null = null;
ipcRenderer.on('input-port', (e) => { input?.close(); input = e.ports[0]; });
ipcRenderer.on('stop', () => { input?.close(); input = null; });
contextBridge.exposeInMainWorld('lms', {
  send: (name: string, ...args: unknown[]) => {
    if (name === 'input') { input?.postMessage(args[0]); return; }
    if (SEND.includes(name)) ipcRenderer.send(name, ...args);
  },
  on: (name: string, fn: (data: any) => void) => { if (RECEIVE.includes(name)) ipcRenderer.on(name, (_e, d) => fn(d)); },
});
