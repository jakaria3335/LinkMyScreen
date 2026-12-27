// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Prepares a release for the download page: public file names, checksums, and latest.json signed with the update key.
// Usage, after npm run dist and npm run dist:win: node tools/make-update.mjs [folder with installers] [output folder]
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { readRelease, signRelease } from '../dist/test/lib.mjs';
const root = path.join(import.meta.dirname, '..');
const from = process.argv[2] ?? path.join(root, 'release'), to = process.argv[3] ?? path.join(root, 'release', 'publish');
const version = process.env.LMS_VERSION ?? JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const secret = readFileSync(process.env.LMS_UPDATE_SECRET ?? path.join(homedir(), 'Developer', 'LinkMyScreen-update-key.txt'), 'utf8').trim();
const key = (process.env.LMS_UPDATE_KEY ?? readFileSync(path.join(root, 'update-key.txt'), 'utf8')).trim();
const log = path.join(root, '..', 'CHANGELOG.md');
const part = existsSync(log) ? readFileSync(log, 'utf8').split(`## [${version}]`)[1]?.split('\n## [')[0] ?? '' : '';
const notes = [...part.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
mkdirSync(to, { recursive: true });
const files = {}, sums = [];
for (const [os, source, name] of [['win', `LinkMyScreen-${version}-Setup.exe`, 'LinkMyScreen-Windows.exe'], ['mac', `LinkMyScreen-${version}-arm64.dmg`, 'LinkMyScreen-Mac.dmg']]) {
  const file = path.join(from, source);
  if (!existsSync(file)) { if (process.env.LMS_ONE_OS) continue; console.error(`Missing ${file}`); process.exit(1); }
  const data = readFileSync(file), sha256 = createHash('sha256').update(data).digest('hex');
  files[os] = { name, size: data.length, sha256 }; sums.push(`${sha256}  ${name}`);
  copyFileSync(file, path.join(to, name));
}
const text = signRelease({ version, notes, files }, secret);
if (readRelease(text, key)?.version !== version) { console.error('update-key.txt does not belong to this secret key. Installed apps would refuse the update.'); process.exit(1); }
writeFileSync(path.join(to, 'latest.json'), text);
writeFileSync(path.join(to, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
writeFileSync(path.join(to, 'notes.md'), `Windows: LinkMyScreen-Windows.exe. Mac with Apple chip: LinkMyScreen-Mac.dmg.\n\n${notes.map((n) => `- ${n}`).join('\n')}\n`);
console.log(`Ready in ${to}: version ${version}, ${Object.keys(files).join(' and ')}`);
