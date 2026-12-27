// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Makes a release: new version number, changelog section, commit and tag.
// Usage: node tools/release.mjs patch|minor|major
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const stop = (m) => { console.error(m); process.exit(1); };
const kind = process.argv[2];
if (!['patch', 'minor', 'major'].includes(kind)) stop('Say which kind: patch, minor or major.');
if (git('branch', '--show-current') !== 'main') stop('Releases are made from main.');
if (git('status', '--porcelain')) stop('There are changes that are not committed yet.');

const file = (f) => path.join(root, f);
const pkg = JSON.parse(readFileSync(file('linkmyscreen/package.json'), 'utf8'));
const [a, b, c] = pkg.version.split('.').map(Number);
const next = kind === 'major' ? `${a + 1}.0.0` : kind === 'minor' ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;

const log = readFileSync(file('CHANGELOG.md'), 'utf8');
const part = log.match(/## \[Unreleased\]\n([\s\S]*?)(?=\n## \[)/);
if (!part?.[1].trim()) stop('Nothing is listed under Unreleased in CHANGELOG.md.');
if (git('tag', '--list', `v${next}`)) stop(`v${next} already exists.`);

const d = new Date(), today = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
writeFileSync(file('CHANGELOG.md'), log.replace('## [Unreleased]\n', () => `## [Unreleased]\n\n## [${next}] - ${today}\n`));
const lock = JSON.parse(readFileSync(file('linkmyscreen/package-lock.json'), 'utf8'));
pkg.version = lock.version = lock.packages[''].version = next;
writeFileSync(file('linkmyscreen/package.json'), JSON.stringify(pkg, null, 2) + '\n');
writeFileSync(file('linkmyscreen/package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
git('add', 'CHANGELOG.md', 'linkmyscreen/package.json', 'linkmyscreen/package-lock.json');
git('commit', '-m', `build: release ${next}`);
git('tag', '-a', `v${next}`, '-m', `LinkMyScreen ${next}`);
console.log(`Released ${next}. Next: build the installers from tag v${next}, see CONTRIBUTING.md.`);
