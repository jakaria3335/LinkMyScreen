// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
declare const lms: { send(name: string, ...a: unknown[]): void; on(name: string, fn: (d: any) => void): void };
const what = document.getElementById('what')!;
const normal = new URLSearchParams(location.search).get('control') === '1' ? 'Someone is controlling this computer' : 'Someone is watching this screen';
what.textContent = normal;
lms.on('moving', (t) => { what.textContent = t || normal; });
document.getElementById('end')!.addEventListener('click', () => lms.send('end'));
// Smaller bar: only the dot, a button to make it big again, and End. It never disappears while someone is connected.
let mini = false;
const miniButton = document.getElementById('mini')!;
miniButton.addEventListener('click', () => {
  mini = !mini;
  document.body.classList.toggle('mini', mini);
  miniButton.setAttribute('aria-label', mini ? 'Show the full bar' : 'Make this bar smaller'); miniButton.title = mini ? 'Show full bar' : 'Make smaller';
  miniButton.innerHTML = mini ? '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"></path></svg>' : '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"><path d="M5 12h14"></path></svg>';
  lms.send('bar-mini', mini);
});
