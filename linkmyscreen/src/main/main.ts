// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import { app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, nativeTheme, net, Menu, Notification, powerSaveBlocker, screen, session, shell, systemPreferences, type Display } from 'electron';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileShare } from './files';
import { Hub, type Incoming, type Trusted } from './server';
import { identityFrom, isKey, newIdentity, type Identity } from '../shared/trust';
import type { Bounds } from './input';
import { Health } from './health';
import { InputProcess } from './input-process';
import { Relay } from './relay';
import { Tunnel } from './tunnel';
import { Updater } from './updater';
import { loadWindows } from './wininput';
import { LineMeter } from '../shared/line';
import { Limiter } from './limiter';
import { menuTemplate, type MenuAction } from './menu';

// Development only: a moving test picture and a helper that prints instead of clicking. Ignored in the installed app.
const TEST = !app.isPackaged && process.env.LMS_TEST === '1';
/** With LMS_TEST: really move the mouse. Only for automatic tests on a computer nobody is using. */
const DRY = TEST && process.env.LMS_REAL_INPUT !== '1';
const WIN = process.platform === 'win32';
declare const __RELAY__: string;
declare const __UPDATE_BASE__: string;
declare const __UPDATE_KEY__: string;
/** The online meeting point, set when the app is built. Empty means same Wi-Fi only. */
const RELAY = (TEST && process.env.LMS_RELAY) || __RELAY__;
if (TEST && process.env.LMS_DATA) { app.setPath('userData', process.env.LMS_DATA); app.setPath('downloads', path.join(process.env.LMS_DATA, 'downloads')); }
// Before reading the crash marker: a second start next to a running session must not look like a crash.
if (!app.requestSingleInstanceLock()) app.exit(0);
const health = new Health((mkdirSync(app.getPath('userData'), { recursive: true }), app.getPath('userData')), app.getVersion());
// Safe picture mode, after sharing crashed: leave the graphics card and its driver out of it.
if (health.safe) app.disableHardwareAcceleration();
// CalculateNativeWinOcclusion: Windows would pause a covered or hidden window, which freezes the shared picture.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion' + (health.safe ? ',AllowWgcScreenCapturer,AllowWgcWindowCapturer,AllowWgcZeroHz' : ''));
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const here = __dirname;
const helperFile = app.isPackaged ? path.join(process.resourcesPath, 'lms-input') : path.join(here, 'lms-input');
const PORT = Number((TEST && process.env.LMS_PORT) || 47800);

let win: BrowserWindow | null = null;
let bar: BrowserWindow | null = null;
let quitting = false;
let port = 0;
let problem = '';
let incoming: Incoming | null = null;
let active: { control: boolean; remote: boolean; display: Display; blocker: number } | null = null;
let sessionIce: unknown[] = [];
let sources: { id: string; display: Display }[] = [];

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const save = () => writeFileSync(settingsFile(), JSON.stringify({ id, key, folder, identity: identity.secret, trusted, saved, names }), { mode: 0o600 });
function load() {
  let s: any = {};
  try { s = JSON.parse(readFileSync(settingsFile(), 'utf8')); } catch { /* first start */ }
  folder = typeof s.folder === 'string' && path.isAbsolute(s.folder) ? s.folder : path.join(TEST ? app.getPath('userData') : os.homedir(), 'LinkMyScreen');
  identity = identityFrom(s.identity) ?? newIdentity();
  trusted = (Array.isArray(s.trusted) ? s.trusted : []).filter((t: any) => isKey(t?.key) && typeof t.name === 'string')
    .map((t: any) => ({ key: t.key, name: t.name.slice(0, 60), control: t.control === true, files: t.files === true, added: Number(t.added) || 0, used: Number(t.used) || 0 })).slice(0, 50);
  saved = cleanSaved(s.saved);
  for (const [k, v] of Object.entries(s.names && typeof s.names === 'object' ? s.names : {}).slice(0, 100)) if (/^\d{9}$/.test(k) && cleanName(v)) names[k] = cleanName(v);
  if (/^\d{9}$/.test(s.id) && /^[0-9a-f]{64}$/.test(s.key)) { id = s.id; key = s.key; save(); }
  else newId(/^\d{9}$/.test(s.id) ? s.id : '');
}
/** The ID, and a secret that proves to the meeting point that this ID belongs to this computer. */
function newId(keep = '') {
  id = keep || String(randomInt(100_000_000, 1_000_000_000));
  key = randomBytes(32).toString('hex');
  save();
}
function newPassword() {
  const letters = '23456789abcdefghjkmnpqrstuvwxyz';
  const pick = () => Array.from({ length: 3 }, () => letters[randomInt(letters.length)]).join('');
  return `${pick()}-${pick()}`;
}
let id = '';
let key = '';
/** This computer's signing key, for computers that saved it. */
let identity: Identity = { secret: '', public: '' };
/** Computers allowed to connect without a password or Accept. */
let trusted: (Trusted & { added: number; used: number })[] = [];
/** Computers this one can connect to without a password (shown in Connect). */
let saved: { id: string; name: string }[] = [];
/** Your own names for saved computers, by ID. */
const names: Record<string, string> = {};
function cleanName(v: unknown) { return String(v ?? '').replace(/[^\p{L}\p{M}\p{N} .,'()&_-]/gu, '').trim().slice(0, 40); }
function rename(id: unknown, name: unknown) {
  if (typeof id !== 'string' || !saved.some((s) => s.id === id)) return;
  const n = cleanName(name); if (n) names[id] = n; else delete names[id];
  save(); push();
  for (const w of BrowserWindow.getAllWindows()) if (isViewer(w)) w.webContents.send('names', names);
}
const isViewer = (w: BrowserWindow | null) => !!w && w !== win && w !== bar && !!RELAY && URL.canParse(w.webContents.getURL()) && new URL(w.webContents.getURL()).origin === new URL(RELAY).origin;
function cleanSaved(v: unknown) {
  return (Array.isArray(v) ? v : []).filter((x: any) => /^\d{9}$/.test(x?.id)).map((x: any) => ({ id: x.id, name: String(x.name ?? '').replace(/[^\p{L}\p{N} .,'()_-]/gu, '').slice(0, 60) || x.id })).slice(0, 50);
}
let folder = ''; // The only folder the other person can reach.
let allowFiles = false;
let share: FileShare | null = null;
let password = newPassword();
const renew = () => { password = newPassword(); push(); };

function addresses(): string[] {
  const found = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => ({ name, address: a.address })));
  found.sort((a, b) => Number(!a.name.startsWith('en')) - Number(!b.name.startsWith('en')));
  return found.map((a) => `http://${a.address}:${port}`);
}
// Windows needs no permission for either.
const permissions = () => ({
  screen: TEST || WIN || systemPreferences.getMediaAccessStatus('screen') === 'granted',
  control: TEST || (WIN ? !!winNative : systemPreferences.isTrustedAccessibilityClient(false)),
});
function push() {
  const change = menu?.getMenuItemById('change-folder'); if (change) change.enabled = !active;
  win?.webContents.send('state', { id, password, urls: port ? addresses() : [], web: RELAY, online: relay.state, os: WIN ? 'win' : 'mac', problem, permissions: permissions(), folder: folder.replace(os.homedir(), '~'), incoming, trusted: trusted.map((t) => ({ key: t.key, name: t.name, control: t.control, files: t.files, used: t.used })), saved: saved.map((x) => ({ ...x, label: names[x.id] ?? '' })), version: app.getVersion(), safe: health.safe, update: updater.state, checking, active: active && { control: active.control, remote: active.remote } });
}

const winNative = WIN && !DRY ? loadWindows() : null;
let noticed = 0;
/** Tells the viewer about a problem on this side, at most every 10 seconds. */
function notice(t: string) { if (Date.now() - noticed < 10_000) return; noticed = Date.now(); win?.webContents.send('notice', t); }
const input = new InputProcess(path.join(here, 'input-worker.cjs'), { win: WIN, helper: helperFile, dry: DRY }, {
  blocked: () => notice('Windows blocked that click or key. The window you clicked is probably running as administrator, which LinkMyScreen cannot control.'),
  log: (l) => process.stdout.write('INPUT ' + l),
});
/** Where a screen is on the desktop. Windows wants real pixels, macOS wants points. */
const area = (d: Display): Bounds => (WIN ? screen.dipToScreenRect(null, d.bounds) : d.bounds);
const updater = new Updater({
  base: __UPDATE_BASE__, key: __UPDATE_KEY__, version: app.getVersion(), exe: app.getPath('exe'), pid: process.pid,
  get folder() { return path.join(app.getPath('userData'), 'update'); },
  os: WIN ? 'win' : process.platform === 'darwin' && process.arch === 'arm64' ? 'mac' : 'other',
  fetch: (url, init) => net.fetch(url, init),
  changed: () => push(),
  found(version) {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: `LinkMyScreen ${version} is ready`, body: 'Open LinkMyScreen and click Update.' });
    n.on('click', show); n.show();
  },
  quit: () => app.quit(),
  openPage: (url) => void shell.openExternal(url),
});
let checking = '';
let menu: Menu | null = null;
async function checkUpdates(asked: boolean) {
  if (asked) { checking = 'Checking...'; push(); }
  const r = await updater.check();
  if (asked) { checking = r === 'latest' ? 'You have the newest version.' : r === 'failed' ? 'Could not check. Try again later.' : ''; push(); }
}
const relay = new Relay(RELAY || 'https://invalid.example', () => id, () => key, {
  open: (link, address) => hub.attach(link, address, true),
  state: () => push(),
  taken: () => { newId(); relay.restart(); push(); },
});
/** Only well-formed STUN and TURN addresses are passed on. */
function cleanIce(list: unknown[]) {
  return list.flatMap((s: any) => {
    const urls = ([] as unknown[]).concat(s?.urls).filter((u): u is string => typeof u === 'string' && /^(stun|turns?):[^\s]{1,200}$/.test(u));
    if (!urls.length) return [];
    const o: Record<string, unknown> = { urls };
    if (typeof s.username === 'string') o.username = s.username.slice(0, 500);
    if (typeof s.credential === 'string') o.credential = s.credential.slice(0, 500);
    return [o];
  }).slice(0, 10);
}
/** Development only: act like a network that blocks every direct way, by hiding all addresses from both computers. */
function blocked(d: any) {
  if (!TEST || process.env.LMS_BLOCK_DIRECT !== '1') return d;
  if (d?.ice) return null;
  return d?.sdp ? { sdp: { ...d.sdp, sdp: String(d.sdp.sdp).replace(/a=candidate.*\r\n/g, '') } } : d;
}
const limiter = new Limiter(() => renew());
const hub = new Hub({
  webRoot: path.join(here, 'web'),
  id: () => id, password: () => password, limiter,
  ask(r) { incoming = r; push(); show(); app.focus({ steal: true }); },
  identity: () => identity,
  trusted: (k) => trusted.find((t) => t.key === k) ?? null,
  async auto(r, device) {
    // A saved computer: no Accept. The bar and a notification still show that someone connected.
    allowFiles = device.files;
    sessionIce = r.remote ? cleanIce(await relay.iceServers()) : [];
    const t = trusted.find((x) => x.key === device.key); if (t) { t.used = Date.now(); save(); }
    if (Notification.isSupported()) new Notification({ title: 'LinkMyScreen', body: `${device.name} connected without asking (saved computer).` }).show();
    hub.answer(true, device.control && permissions().control, sessionIce);
  },
  remember(k, name) {
    trusted = trusted.filter((t) => t.key !== k);
    trusted.unshift({ key: k, name, control: lastAnswer.control, files: lastAnswer.files, added: Date.now(), used: Date.now() });
    trusted = trusted.slice(0, 50); save(); push();
  },
  askCancelled() { incoming = null; push(); },
  start: (control, remote) => void begin(control, remote).catch((e) => { health.log(`could not start sharing: ${e}`); hub.end('no-picture'); }),
  signal: (d) => { const x = blocked(d); if (x) win?.webContents.send('signal', x); },
  ended() {
    closeTunnel(); clearInterval(lineTimer);
    clearTimeout(slow); gpuCrashes = 0; health.sessionEnded(); health.log('session ended');
    if (active) powerSaveBlocker.stop(active.blocker);
    active = null; incoming = null; allowFiles = false; sessionIce = [];
    void share?.close(); share = null;
    void input.stop();
    bar?.destroy(); bar = null;
    win?.webContents.send('stop');
    renew();
  },
});

async function listSources() {
  const displays = screen.getAllDisplays();
  if (TEST) return displays.map((display) => ({ id: 'test', display }));
  const found = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  return found.map((s, i) => ({ id: s.id, display: displays.find((d) => String(d.id) === s.display_id) ?? displays[i] ?? screen.getPrimaryDisplay() }));
}
async function begin(control: boolean, remote: boolean) {
  incoming = null;
  health.sessionStarted();
  try { sources = await listSources(); } catch (e) { health.log(`screens: ${e}`); sources = []; }
  if (!hub.busy()) { health.sessionEnded(); return; } // they left meanwhile
  if (!sources.length) { hub.end('no-picture'); return; }
  const first = Math.max(0, sources.findIndex((s) => s.display.id === screen.getPrimaryDisplay().id));
  active = { control, remote, display: sources[first].display, blocker: powerSaveBlocker.start('prevent-display-sleep') };
  health.log(`session: ${remote ? 'internet' : 'same network'}, ${control ? 'control' : 'view only'}, ${sources.length} screens, main ${active.display.size.width}x${active.display.size.height} at ${active.display.scaleFactor}`);
  clearTimeout(slow); slow = setTimeout(() => recover('sharing did not start in 20 seconds'), 20_000);
  if (control && win) input.start(win.webContents, area(active.display));
  if (allowFiles) {
    try {
      mkdirSync(folder, { recursive: true });
      share = new FileShare(folder, (m) => win?.webContents.send('files', m), (text) => bar?.webContents.send('moving', text));
    } catch { share = null; }
  }
  showBar();
  if (remote) watchLine();
  push();
  win?.webContents.send('start', { control, files: !!share, remote, safe: health.safe, os: WIN ? 'win' : 'mac', ice: sessionIce, host: os.hostname().replace(/\.local$/, ''), sources: sources.map((s) => s.id), current: first });
}

/** Times this computer's own internet during a session: a tiny question to the nearest server every 3 seconds. */
let lineTimer: NodeJS.Timeout | undefined;
function watchLine() {
  clearInterval(lineTimer);
  const m = new LineMeter(), extra = TEST ? Number(process.env.LMS_SLOW_LINE) || 0 : 0; let first = true;
  const ask = async () => {
    const t = performance.now();
    const ok = await net.fetch(new URL('/logo.svg', RELAY).href, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(2800) }).then((r) => r.ok, () => false);
    if (first) { first = false; return; } // opening the connection takes longer and says nothing
    m.add(ok ? performance.now() - t + extra : null); win?.webContents.send('line', m.read());
  };
  void ask(); lineTimer = setInterval(() => void ask(), 3000);
}
let slow: NodeJS.Timeout | undefined;
let gpuCrashes = 0, recovering = false;
const reloads: number[] = [];
/** The part that shares the screen stopped. Tell the person in control, then get ready for them again: nobody may be sitting here. */
function recover(why: string) {
  if (quitting || recovering) return;
  const during = !!active;
  health.log(`${why}${during ? ' (during a session)' : ''}`);
  if (during) hub.end('crashed');
  while (reloads.length && reloads[0] < Date.now() - 60_000) reloads.shift();
  reloads.push(Date.now());
  if (!health.safe && (during || reloads.length > 3)) {
    recovering = true; health.safeNext(); health.log('starting again in safe picture mode');
    // A moment for the message to leave and for held keys to be let go.
    void Promise.all([input.stop(), new Promise((r) => setTimeout(r, 800))]).then(() => { app.relaunch(); app.exit(0); });
  } else if (reloads.length <= 6) setTimeout(() => win?.webContents.reload(), 300);
}
app.on('child-process-gone', (_e, d) => {
  if (quitting || d.reason === 'clean-exit') return;
  health.log(`helper stopped: ${d.type} ${d.name ?? ''} ${d.reason} ${d.exitCode}`);
  if (d.type === 'GPU' && active && ++gpuCrashes >= 2) recover('the graphics process keeps stopping');
});
function secure(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
}
const prefs = { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false };
function show() {
  if (!win) {
    win = new BrowserWindow({ width: 980, height: 800, minWidth: 420, minHeight: 560, backgroundColor: '#0d1424', title: 'LinkMyScreen', webPreferences: { ...prefs, backgroundThrottling: false } });
    secure(win);
    // On Windows only the home window has the menu, so every key pressed in a control window goes to the other computer.
    if (WIN) win.setMenu(menu);
    void win.loadFile(path.join(here, 'app', 'index.html'));
    win.webContents.on('did-finish-load', push);
    win.webContents.on('render-process-gone', (_e, d) => recover(`window stopped: ${d.reason} ${d.exitCode}`));
    win.on('session-end', () => health.sessionEnded()); // Windows is shutting down: not a crash
    win.on('close', (e) => { if (!quitting) { e.preventDefault(); win?.hide(); } });
  }
  win.show();
}
/** Control another computer: the same viewer page Chrome uses, from the meeting point, in a locked-down window of its own. */
function openViewer(id: string, password: string) {
  if (!RELAY) return;
  const origin = new URL(RELAY).origin;
  const v = new BrowserWindow({ width: 1280, height: 820, minWidth: 640, minHeight: 480, backgroundColor: '#0d1424', title: 'LinkMyScreen', webPreferences: { partition: 'persist:viewer', preload: path.join(here, 'viewer-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  v.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== origin) e.preventDefault(); });
  v.webContents.once('did-finish-load', () => {
    void v.webContents.executeJavaScript(`(() => { const f = document.getElementById('form'); if (!f) return;
      document.getElementById('id').value = ${JSON.stringify(id)}; document.getElementById('password').value = ${JSON.stringify(password)}; f.requestSubmit(); })()`).catch(() => {});
  });
  void v.loadURL(origin + '/');
}
function viewerSession() {
  const s = session.fromPartition('persist:viewer');
  s.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'));
  s.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen');
  // Files saved from their computer go straight to Downloads, never over an existing file.
  s.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads'), name = path.basename(item.getFilename()) || 'file', ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
    let to = path.join(dir, name);
    for (let n = 1; existsSync(to); n++) to = path.join(dir, `${stem} (${n})${ext}`);
    item.setSavePath(to);
  });
}

function showBar() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = 400;
  bar = new BrowserWindow({ width, height: 52, x: Math.round(area.x + (area.width - width) / 2), y: area.y + 6, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: true, show: false, backgroundColor: '#0d1424', webPreferences: prefs });
  secure(bar);
  bar.setAlwaysOnTop(true, 'screen-saver');
  bar.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  bar.on('close', (e) => { if (active) e.preventDefault(); });
  void bar.loadFile(path.join(here, 'app', 'bar.html'), { query: { control: active?.control ? '1' : '0' } });
  bar.once('ready-to-show', () => bar?.showInactive());
}

/** Commands only the home window and the session bar may give, never the window that shows a page from the internet. */
function onOwn(name: string, fn: (e: Electron.IpcMainEvent, ...args: any[]) => void) {
  ipcMain.on(name, (e, ...args) => { if (e.sender === win?.webContents || (bar && e.sender === bar.webContents)) fn(e, ...args); });
}
const SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?';
// Nobody may be sitting at this computer: write a surprise in the problem log instead of showing an error window.
process.on('uncaughtException', (e) => health.log(`unexpected error: ${String(e?.stack ?? e).slice(0, 600)}`));
onOwn('ready', push);
onOwn('renew', renew);
onOwn('copy', (_e, what) => clipboard.writeText(what === 'id' ? id : what === 'password' ? password : RELAY || addresses()[0] || ''));
let lastAnswer = { control: false, files: false };
onOwn('answer', async (_e, accept: unknown, control: unknown, files: unknown, remember: unknown) => {
  allowFiles = accept === true && files === true;
  lastAnswer = { control: control === true && permissions().control, files: allowFiles };
  // Over the internet, both computers get the addresses that help them find a way to each other.
  sessionIce = accept === true && hub.remote() ? cleanIce(await relay.iceServers()) : [];
  hub.answer(accept === true, control === true && permissions().control, sessionIce, remember === true);
});
onOwn('forget', (e, k: unknown) => {
  if (e.sender !== win?.webContents || !isKey(k)) return;
  trusted = trusted.filter((t) => t.key !== k); save();
  // Taking a computer off the list also ends its session.
  if (hub.deviceKey() === k) hub.end();
  push();
});
onOwn('files', (_e, m: unknown) => { if (typeof m === 'string' || m instanceof Uint8Array) share?.message(m); });
onOwn('choose-folder', () => void chooseFolder());
async function chooseFolder() {
  if (!win || active) return;
  const r = await dialog.showOpenDialog(win, { title: 'Folder for sharing files', defaultPath: folder, buttonLabel: 'Use this folder', properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0] && !active) { folder = r.filePaths[0]; save(); push(); }
}
function openFolder() { try { mkdirSync(folder, { recursive: true }); } catch { /* shown by Finder */ } void shell.openPath(folder); }
onOwn('open-folder', openFolder);
const PROJECT = 'https://github.com/jakaria3335/LinkMyScreen';
const LINKS = { help: `${PROJECT}/blob/main/HOW%20TO%20USE.md`, source: PROJECT, report: `${PROJECT}/issues` };
function openLink(which: keyof typeof LINKS) { if (TEST) health.log(`link ${LINKS[which]}`); else void shell.openExternal(LINKS[which]); }
onOwn('link', (e, which: unknown) => { if (e.sender === win?.webContents && (which === 'help' || which === 'source' || which === 'report')) openLink(which); });
function menuAction(a: MenuAction) {
  switch (a) {
    case 'about': case 'connect': show(); win?.webContents.send('open', a); break;
    case 'check': show(); win?.webContents.send('open', 'about'); void checkUpdates(true); break;
    case 'home': show(); break;
    case 'open-folder': openFolder(); break;
    case 'change-folder': show(); void chooseFolder(); break;
    case 'close': BrowserWindow.getFocusedWindow()?.close(); break;
    case 'log': shell.showItemInFolder(health.logFile); break;
    default: openLink(a);
  }
}
if (TEST) onOwn('test-menu', (_e, a: string) => menu?.getMenuItemById(a)?.click());
onOwn('end', (e, why: unknown) => hub.end(e.sender === win?.webContents && (why === 'no-picture' || why === 'no-route') ? why : 'ended'));
onOwn('signal', (_e, d) => { if (d?.sdp) clearTimeout(slow); const x = blocked(d); if (x) hub.signal(x); });
// No direct way between the two computers after a few seconds: carry the (already encrypted) picture through the meeting point.
let tunnel: Tunnel | null = null;
function closeTunnel() {
  if (!tunnel) return;
  const s = tunnel.stats;
  health.log(`tunnel closed: ${s.sent} messages out (${Math.round(s.bytesSent / 1024)} KB), ${s.received} in (${Math.round(s.bytesReceived / 1024)} KB), ${s.dropped} dropped, ${s.repairs} repairs`);
  tunnel.close(); tunnel = null; relay.raw({ t: 'tun' });
}
onOwn('tunnel', (e) => {
  if (e.sender !== win?.webContents || !active?.remote || tunnel) return;
  const token = randomBytes(16).toString('hex'), mine = (tunnel = new Tunnel(RELAY, id, token, 'host', (l) => health.log(l)));
  health.log('no direct way yet, opening the tunnel');
  relay.raw({ t: 'tun', k: token });
  hub.signal({ tunnel: token });
  mine.open().then((door) => { if (tunnel === mine) win?.webContents.send('door', door); }, (err) => health.log(`tunnel: ${err?.message}`));
});
if (TEST) onOwn('tunnel-freeze', () => { tunnel?.freeze(); for (const t of viewerTunnels.values()) t.freeze(); });
if (TEST) onOwn('tunnel-stats', () => { const s = tunnel?.stats; if (s) health.log(`tunnel now: ${s.sent} ${s.bytesSent} ${s.received} ${s.bytesReceived} ${s.dropped}`); });
if (TEST) Tunnel.far = Number(process.env.LMS_FAR) || 0;
const viewerTunnels = new Map<number, Tunnel>();
function endViewerTunnel(wc: number) { const s = viewerTunnels.get(wc)?.stats; if (s) health.log(`viewer tunnel closed: ${s.sent} messages out, ${s.received} in, ${s.dropped} dropped`); viewerTunnels.get(wc)?.close(); viewerTunnels.delete(wc); }
ipcMain.handle('viewer-tunnel', async (e, to: unknown, token: unknown) => {
  if (!isViewer(BrowserWindow.fromWebContents(e.sender)) || typeof to !== 'string' || !/^\d{9}$/.test(to) || typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) return null;
  const wc = e.sender.id; endViewerTunnel(wc);
  const t = new Tunnel(RELAY, to, token, 'viewer', (l) => health.log(l)); viewerTunnels.set(wc, t);
  e.sender.once('destroyed', () => endViewerTunnel(wc));
  return t.open().catch(() => null);
});
ipcMain.on('viewer-tunnel-end', (e) => endViewerTunnel(e.sender.id));
onOwn('log', (e, line: unknown) => { if (e.sender === win?.webContents && typeof line === 'string') health.log(line); });
onOwn('open-log', (e) => { if (e.sender === win?.webContents) shell.showItemInFolder(health.logFile); });
// Mouse and keyboard go from the window straight to the input process (input-worker.ts), which only runs when control was allowed.
onOwn('screen', (_e, i: unknown) => { if (active && typeof i === 'number' && sources[i]) { active.display = sources[i].display; input.move(area(active.display)); } });
onOwn('permission', async (_e, which) => {
  if (WIN) return;
  if (which === 'screen') {
    // Asking for the screen list once makes macOS add the app to its settings list.
    await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } }).catch(() => []);
    void shell.openExternal(SETTINGS + 'Privacy_ScreenCapture');
  } else {
    systemPreferences.isTrustedAccessibilityClient(true);
    void shell.openExternal(SETTINGS + 'Privacy_Accessibility');
  }
});
onOwn('bar-mini', (e, mini: unknown) => {
  if (!bar || e.sender !== bar.webContents) return;
  const area = screen.getPrimaryDisplay().workArea, width = mini ? 190 : 400;
  bar.setBounds({ x: Math.round(area.x + (area.width - width) / 2), y: area.y + 6, width, height: 52 });
});
onOwn('connect', (e, id: unknown, password: unknown) => {
  if (e.sender !== win?.webContents || typeof id !== 'string' || typeof password !== 'string') return;
  // No password only for a computer saved before.
  if (!/^\d{9}$/.test(id) || !(/^[a-z0-9]{1,20}$/.test(password) || (password === '' && saved.some((s) => s.id === id)))) return;
  openViewer(id, password);
});
/** The viewer page keeps the keys; it only tells the app which computers are saved, to show them in Connect. */
ipcMain.on('saved-list', (e, list: unknown) => {
  if (!isViewer(BrowserWindow.fromWebContents(e.sender))) return;
  saved = cleanSaved(list); save(); push();
});
ipcMain.on('names', (e) => { if (isViewer(BrowserWindow.fromWebContents(e.sender))) e.sender.send('names', names); });
ipcMain.on('rename', (e, id: unknown, name: unknown) => { if (e.sender === win?.webContents || isViewer(BrowserWindow.fromWebContents(e.sender))) rename(id, name); });
onOwn('update', (e) => { if (e.sender === win?.webContents) void updater.install(); });
onOwn('check-update', (e) => { if (e.sender === win?.webContents) void checkUpdates(true); });
onOwn('restart', () => { app.relaunch(); app.quit(); });

app.on('second-instance', show);
app.on('activate', show);
app.on('window-all-closed', () => {});
app.on('before-quit', (e) => {
  quitting = true; relay.stop();
  // Let go of held keys and buttons first, so nothing stays pressed after the app is gone.
  if (input.running) { e.preventDefault(); void input.stop().then(() => app.quit()); }
  hub.close();
});
void app.whenReady().then(async () => {
  load();
  health.log(`${process.platform} ${os.release()} ${process.arch}, ${os.cpus()[0]?.model.trim()}, ${Math.round(os.totalmem() / 2 ** 30)} GB`);
  void app.getGPUInfo('basic').then((g: any) => health.log('graphics ' + JSON.stringify((g.gpuDevice ?? []).map((d: any) => ({ vendor: d.vendorId, device: d.deviceId, driver: d.driverVersion, active: d.active }))))).catch(() => {});
  // No Reload or developer tools in the menu: keys pressed while controlling another computer must not reload a window.
  nativeTheme.themeSource = 'dark'; // The title bar and menu match the app.
  menu = Menu.buildFromTemplate(menuTemplate(!WIN, menuAction));
  Menu.setApplicationMenu(WIN ? null : menu);
  viewerSession();
  session.defaultSession.setPermissionRequestHandler((wc, _permission, done) => done(wc === win?.webContents));
  if (WIN ? !TEST && !winNative : !existsSync(helperFile)) problem = 'Mouse and keyboard control could not start. Please install LinkMyScreen again.';
  try { port = await hub.listen(PORT); } catch { problem = `Port ${PORT} is already in use by another app, so nobody can connect.`; }
  if (RELAY) relay.start();
  show();
  setInterval(push, 3000);
  if (app.isPackaged || (TEST && process.env.LMS_UPDATES === '1')) {
    setTimeout(() => void checkUpdates(false), TEST ? 500 : 10_000);
    setInterval(() => void checkUpdates(false), 3_600_000);
  }
});
