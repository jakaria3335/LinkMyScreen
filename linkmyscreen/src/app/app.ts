// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import './host';
import { renameRow } from '../ui/rename';
declare const lms: { send(name: string, ...a: unknown[]): void; on(name: string, fn: (d: any) => void): void };
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const about = $<HTMLDialogElement>('about');
let skipped = false, openSetup = false, asking = '', allowControl = true, allowFiles = false, remember = false, last: any = null;

function view(name: string) { for (const v of ['home', 'setup', 'incoming']) $(v).hidden = v !== name; }
function text(id: string, value: string) { if ($(id).textContent !== value) $(id).textContent = value; }

function draw(s: any) {
  last = s;
  text('my-id', s.id.replace(/(\d{3})(?=\d)/g, '$1 '));
  text('my-password', s.password);
  if (s.web) {
    // Online: works from anywhere. The same-Wi-Fi address still works as a backup.
    text('address', s.web.replace(/^https:\/\//, ''));
    text('address-label', 'Address, works from anywhere');
    text('step-1', 'Use Chrome on any computer, anywhere');
    const lan = s.urls[0] ? ` On the same Wi-Fi you can also use ${s.urls[0]}` : '';
    text('other-addresses', s.online === 'online' ? `Online.${lan}` : s.online === 'connecting' ? `Going online...${lan}` : `Not online right now. Check the internet connection; it keeps trying.${lan}`);
    $('other-addresses').classList.toggle('bad', s.online !== 'online' && s.online !== 'connecting');
  } else {
    text('address', s.urls[0] ?? 'Not connected to a network');
    text('other-addresses', s.urls.length > 1 ? 'If that does not open, try ' + s.urls.slice(1).join(' or ') : '');
  }
  $('connect-card').hidden = !s.web;
  drawLists(s);
  drawUpdate(s);
  text('problem', s.problem); $('problem').hidden = !s.problem;
  for (const p of ['screen', 'control'] as const) { $(`${p}-ok`).hidden = !s.permissions[p]; $(`${p}-open`).hidden = s.permissions[p]; }
  const ready = s.permissions.screen && s.permissions.control;
  $('need-setup').hidden = ready;
  text('status', s.incoming ? 'Incoming request' : s.active ? (s.active.control ? 'Being controlled' : 'Being watched') : !s.permissions.screen ? 'Setup needed' : s.web && s.online !== 'online' ? (s.online === 'connecting' ? 'Going online' : 'Not online') : 'Ready to connect');
  $('end').hidden = !s.active;
  $('setup-skip').hidden = ready; $('setup-restart').hidden = ready;
  text('setup-done', ready ? 'Finish setup' : 'Check again');
  text('folder', s.folder); text('in-folder', `They only see this folder: ${s.folder}`);
  $<HTMLButtonElement>('change-folder').disabled = !!s.active;
  if (s.incoming) {
    about.close(); // Never cover the Accept window.
    const key = s.incoming.name + s.incoming.address;
    if (asking !== key) { asking = key; allowControl = s.permissions.control; allowFiles = false; remember = false; $('accept').focus(); }
    $('remember-row').hidden = !s.incoming.canRemember; $('remember').setAttribute('aria-checked', String(remember));
    text('in-name', `${s.incoming.name} wants to connect`);
    text('in-detail', `${s.incoming.remote ? 'Over the internet, from' : 'From'} ${s.incoming.address}. ${s.incoming.passwordOk ? 'They typed the right password.' : 'They did not give a password.'} Only accept if you know this person and expected them.`);
    const t = $<HTMLButtonElement>('allow-control');
    t.setAttribute('aria-checked', String(allowControl)); t.disabled = !s.permissions.control;
    $('allow-files').setAttribute('aria-checked', String(allowFiles));
    text('control-note', s.permissions.control ? 'Off means they can only watch' : 'Turn on Accessibility in setup to allow this');
    $<HTMLButtonElement>('accept').disabled = !s.permissions.screen;
    $('no-screen').hidden = s.permissions.screen;
    return view('incoming');
  }
  asking = '';
  view(openSetup || (!ready && !skipped) ? 'setup' : 'home');
}
const click = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
function copy(id: string, what: string) { click(id, () => { lms.send('copy', what); $(id).classList.add('done'); setTimeout(() => $(id).classList.remove('done'), 1200); }); }
copy('copy-id', 'id'); copy('copy-password', 'password'); copy('copy-address', 'address');
click('renew', () => lms.send('renew'));
click('end', () => lms.send('end'));
click('accept', () => lms.send('answer', true, allowControl, allowFiles, remember && !!last?.incoming?.canRemember));
click('remember', () => { remember = !remember; draw(last); });
click('decline', () => lms.send('answer', false, false));
click('allow-control', () => { allowControl = !allowControl; draw(last); });
click('allow-files', () => { allowFiles = !allowFiles; draw(last); });
for (const b of ['change-folder', 'in-change-folder']) click(b, () => lms.send('choose-folder'));
click('open-folder', () => lms.send('open-folder'));
click('need-setup-open', () => { openSetup = true; draw(last); });
click('setup-done', () => { if (last.permissions.screen && last.permissions.control) { openSetup = false; draw(last); } else lms.send('ready'); });
click('setup-skip', () => { skipped = true; openSetup = false; draw(last); });
click('setup-restart', () => lms.send('restart'));
click('screen-open', () => lms.send('permission', 'screen'));
click('control-open', () => lms.send('permission', 'control'));
lms.on('state', draw);
lms.send('ready');

// Control another computer: the ID and password go to the main process, which opens their screen in its own window.
$('their-id').addEventListener('input', () => { const b = $<HTMLInputElement>('their-id'); b.value = b.value.replace(/\D/g, '').slice(0, 9).replace(/(\d{3})(?=\d)/g, '$1 '); });
$('connect').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $<HTMLInputElement>('their-id').value.replace(/\D/g, ''), pw = $<HTMLInputElement>('their-password').value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const say = (m: string, bad = false) => { text('connect-message', m); $('connect-message').classList.toggle('bad', bad); };
  if (id.length !== 9) return say('The ID has 9 numbers.', true);
  if (last && id === last.id) return say('That is this computer\'s own ID. Type the ID shown on their computer.', true);
  if (!pw && !(last?.saved ?? []).some((x: any) => x.id === id)) return say('Type the password shown on their computer.', true);
  lms.send('connect', id, pw);
  $<HTMLInputElement>('their-password').value = '';
  say('Opening a new window. They need to click Accept.');
});

// Saved computers: the ones that can come in here without asking, and the ones this computer can reach without a password.
const item = (label: string, button: string, fn: () => void, primary = false, rename?: (li: HTMLLIElement) => void) => {
  const li = document.createElement('li'), name = document.createElement('span'), b = document.createElement('button');
  name.className = 'saved-name'; name.textContent = label;
  b.className = primary ? 'btn small primary' : 'btn small'; b.textContent = button; b.addEventListener('click', fn);
  li.append(name, b);
  if (rename) { const r = document.createElement('button'); r.className = 'btn small'; r.textContent = 'Rename'; r.addEventListener('click', () => rename(li)); li.append(r); }
  return li;
};
let listsKey = '';
function drawLists(s: any) {
  const k = JSON.stringify([s.trusted, s.saved]);
  if (k === listsKey) return; listsKey = k;
  const ago = (t: number) => { if (!t) return 'never'; const d = Math.round((Date.now() - t) / 86400000); return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
  $('trusted-box').hidden = !s.trusted.length;
  $('trusted').replaceChildren(...s.trusted.map((t: any) => item(`${t.name} · ${t.control ? 'control' : 'view only'}${t.files ? ', files' : ''} · last ${ago(t.used)}`, 'Remove', () => {
    if (confirm(`Remove ${t.name}? It will need a password and your Accept again.`)) lms.send('forget', t.key);
  })));
  $('my-saved-box').hidden = !s.saved.length; $('connect-hint').hidden = !!s.saved.length;
  $('my-saved').replaceChildren(...s.saved.map((x: any) => item(`${x.label ? `${x.label} · ` : ''}${x.name} · ${x.id.replace(/(\d{3})(?=\d)/g, '$1 ')}`, 'Connect', () => {
    lms.send('connect', x.id, ''); text('connect-message', `Connecting to ${x.label || x.name}...`);
  }, true, (li) => renameRow(li, x.label, x.name, (name) => { listsKey = ''; if (name === null) drawLists(last); else lms.send('rename', x.id, name); }))));
}
function drawUpdate(s: any) {
  const u = s.update;
  const version = `Version ${s.version}${s.safe ? ', safe picture mode' : ''}`;
  text('version', version); text('about-version', version);
  text('checking', s.checking || (u ? `Version ${u.version} ${u.state === 'downloading' ? `is downloading: ${u.percent}%` : u.state === 'installing' ? 'is installing' : u.state === 'failed' ? 'did not install' : 'is ready'}` : ''));
  const busy = u?.state === 'downloading' || u?.state === 'installing';
  $('about-update').hidden = !u || busy; $('check-update').hidden = !!u; text('about-update', u?.state === 'failed' ? 'Try again' : 'Update');
  $('update-box').hidden = !u;
  if (!u) return;
  text('update-title', u.state === 'downloading' ? `Downloading version ${u.version}: ${u.percent}%` : u.state === 'installing' ? `Installing version ${u.version}. LinkMyScreen will close and open again.` : `Version ${u.version} is ready`);
  text('update-notes', u.state === 'failed' ? u.message : u.state === 'available' ? [...u.notes, s.active ? 'Updating ends the session. The app opens again by itself.' : ''].filter(Boolean).join(' · ') : '');
  $('update').hidden = u.state === 'downloading' || u.state === 'installing';
  text('update', u.state === 'failed' ? 'Try again' : 'Update');
}
for (const b of ['update', 'about-update']) click(b, () => lms.send('update'));
click('check-update', () => lms.send('check-update'));
click('open-log', () => lms.send('open-log'));
// About, and the items in the menu that belong to this window.
const openAbout = () => { if (!about.open && !last?.incoming) about.showModal(); };
click('open-about', openAbout);
click('about-close', () => about.close());
for (const l of ['help', 'source']) click(`link-${l}`, () => lms.send('link', l));
lms.on('open', (what) => {
  if (what === 'about') return openAbout();
  about.close(); skipped = true; openSetup = false; if (last) draw(last);
  $('their-id').focus();
});
