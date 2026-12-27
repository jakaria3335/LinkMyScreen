// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
// Makes the key that signs updates, once. The secret half stays outside this project and must be kept safe:
// without it, installed apps cannot be updated with one click anymore.
import { ed25519 } from '@noble/curves/ed25519.js';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
const file = process.env.LMS_UPDATE_SECRET ?? path.join(homedir(), 'Developer', 'LinkMyScreen-update-key.txt');
if (existsSync(file)) { console.error(`There is already a key in ${file}. Not replacing it.`); process.exit(1); }
const hex = (b) => Buffer.from(b).toString('hex'), k = ed25519.keygen();
writeFileSync(file, hex(k.secretKey) + '\n', { mode: 0o600, flag: 'wx' });
writeFileSync(process.env.LMS_UPDATE_PUBLIC ?? path.join(import.meta.dirname, '..', 'update-key.txt'), hex(k.publicKey) + '\n');
console.log(`Secret key saved in ${file}. Keep a backup of it, and never share it.`);
