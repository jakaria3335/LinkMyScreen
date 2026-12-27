// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// What the viewer window can share with the app: which computers it can reach without a password, and your names for them.
import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('lmsApp', {
  saved: (list: unknown) => ipcRenderer.send('saved-list', list),
  names: (fn: (names: Record<string, string>) => void) => { ipcRenderer.on('names', (_e, n) => fn(n)); ipcRenderer.send('names'); },
  /** The way around a blocked network: opens this computer's end and says where WebRTC finds it. */
  tunnel: (id: string, token: string) => ipcRenderer.invoke('viewer-tunnel', id, token),
  tunnelEnd: () => ipcRenderer.send('viewer-tunnel-end'),
  rename: (id: string, name: string) => ipcRenderer.send('rename', id, name),
});
