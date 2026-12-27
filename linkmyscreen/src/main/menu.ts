// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import type { MenuItemConstructorOptions as Item } from 'electron';

export type MenuAction = 'about' | 'check' | 'connect' | 'open-folder' | 'change-folder' | 'close' | 'home' | 'help' | 'source' | 'report' | 'log';
/**
 * The menu. Our own items have no keyboard shortcuts on purpose: on a Mac the menu belongs to every window,
 * and a shortcut here would never reach the computer you are controlling.
 */
export function menuTemplate(mac: boolean, run: (a: MenuAction) => void): Item[] {
  const item = (label: string, a: MenuAction): Item => ({ id: a, label, click: () => run(a) });
  const line: Item = { type: 'separator' };
  const about = item('About LinkMyScreen', 'about'), check = item('Check for Updates...', 'check');
  return [
    ...(mac ? [{ label: 'LinkMyScreen', submenu: [about, check, line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, { role: 'quit' }] } as Item] : []),
    { label: mac ? 'File' : '&File', submenu: [
      item('Connect to a Computer', 'connect'), line,
      item('Open Shared Folder', 'open-folder'), item('Change Shared Folder...', 'change-folder'), line,
      item('Close Window', 'close'),
      ...(mac ? [] : [{ role: 'quit', label: 'Exit' } as Item]),
    ] },
    { label: mac ? 'Edit' : '&Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, line, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: mac ? 'Window' : '&Window', role: mac ? 'window' : undefined, submenu: [
      { role: 'minimize' }, ...(mac ? [{ role: 'zoom' } as Item, line, item('LinkMyScreen Home', 'home'), { role: 'front' } as Item] : []),
    ] },
    { label: mac ? 'Help' : '&Help', role: mac ? 'help' : undefined, submenu: [
      item('How to Use LinkMyScreen', 'help'), item('Report a Problem', 'report'), item('Show Problem Log', 'log'), line,
      item('Source Code on GitHub', 'source'),
      ...(mac ? [] : [line, check, about]),
    ] },
  ];
}
