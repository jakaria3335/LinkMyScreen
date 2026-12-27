// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
rmSync('dist', { recursive: true, force: true });
for (const d of ['dist/app', 'dist/web', 'dist/test']) mkdirSync(d, { recursive: true });
const base = { bundle: true, logLevel: 'warning', legalComments: 'eof' };
// The address of the online meeting point, from relay-url.txt (written after it is put online).
const relay = (process.env.LMS_RELAY ?? (existsSync('relay-url.txt') ? readFileSync('relay-url.txt', 'utf8') : '')).trim();
if (relay && !/^https:\/\/[a-z0-9.-]+\/?$/.test(relay)) throw new Error('relay-url.txt must hold one https address');
// Where new versions are published, and the key they must be signed with (the public half; the secret half is never in this folder).
const updateBase = process.env.LMS_UPDATE_BASE ?? 'https://github.com/jakaria3335/LinkMyScreen-Download/releases';
const updateKey = (process.env.LMS_UPDATE_KEY ?? (existsSync('update-key.txt') ? readFileSync('update-key.txt', 'utf8') : '')).trim();
if (!/^[0-9a-f]{64}$/.test(updateKey)) throw new Error('update-key.txt must hold the public update key');
await Promise.all([
  build({ ...base, entryPoints: ['src/main/main.ts'], platform: 'node', format: 'cjs', external: ['electron', 'bufferutil', 'utf-8-validate', '@koromix/*'], outfile: 'dist/main.cjs', define: { __RELAY__: JSON.stringify(relay.replace(/\/$/, '')), __UPDATE_BASE__: JSON.stringify(updateBase), __UPDATE_KEY__: JSON.stringify(updateKey) } }),
  build({ ...base, entryPoints: ['src/main/input-worker.ts'], platform: 'node', format: 'cjs', external: ['electron', '@koromix/*'], outfile: 'dist/input-worker.cjs' }),
  build({ ...base, entryPoints: ['src/app/preload.ts'], platform: 'node', format: 'cjs', external: ['electron'], outfile: 'dist/preload.cjs' }),
  build({ ...base, entryPoints: ['src/app/viewer-preload.ts'], platform: 'node', format: 'cjs', external: ['electron'], outfile: 'dist/viewer-preload.cjs' }),
  build({ ...base, entryPoints: ['src/app/app.ts', 'src/app/bar.ts'], format: 'iife', outdir: 'dist/app' }),
  build({ ...base, entryPoints: ['src/web/viewer.ts'], format: 'iife', target: 'chrome110', outdir: 'dist/web' }),
  build({ ...base, entryPoints: ['src/test-entry.ts'], platform: 'node', format: 'esm', external: ['ws', 'koffi', '@koromix/*'], outfile: 'dist/test/lib.mjs' }),
]);
// Security headers for the Chrome page when the meeting point serves it.
writeFileSync('dist/web/_headers', `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src blob: mediastream:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  Cache-Control: no-cache
`);
cpSync('src/app/index.html', 'dist/app/index.html'); cpSync('src/app/bar.html', 'dist/app/bar.html'); cpSync('src/web/index.html', 'dist/web/index.html');
for (const to of ['dist/app', 'dist/web']) {
  cpSync('src/ui/style.css', `${to}/style.css`); cpSync('src/ui/logo.svg', `${to}/logo.svg`);
  for (const [font, w] of [['space-grotesk', 700], ['inter', 400], ['inter', 600], ['jetbrains-mono', 500], ['jetbrains-mono', 700]])
    cpSync(`node_modules/@fontsource/${font}/files/${font}-latin-${w}-normal.woff2`, `${to}/${font}-${w}.woff2`);
}
// The licences that travel with the installed apps.
mkdirSync('dist/licenses');
for (const f of ['LICENSE', 'NOTICE.md']) cpSync(`../${f}`, `dist/licenses/${f}`);
writeFileSync('dist/licenses/THIRD-PARTY-LICENSES.txt', ['electron', 'ws', 'koffi', '@noble/curves', '@noble/hashes', '@fontsource/inter', '@fontsource/space-grotesk', '@fontsource/jetbrains-mono'].map((n) => {
  const file = readdirSync(`node_modules/${n}`).find((f) => /^licen[sc]e/i.test(f));
  if (!file) throw new Error(`no licence found for ${n}`);
  return `${n}\n${'='.repeat(n.length)}\n\n${readFileSync(`node_modules/${n}/${file}`, 'utf8').trim()}\n`;
}).join('\n\n'));
if (process.platform === 'darwin') execFileSync('swiftc', ['-O', 'native/mac/input.swift', '-o', 'dist/lms-input'], { stdio: 'inherit' });
