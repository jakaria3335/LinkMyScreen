// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { menuTemplate } from '../dist/test/lib.mjs';
const flat = (t) => t.flatMap((m) => m.submenu.map((i) => ({ menu: m.label.replace('&', ''), ...i })));
for (const mac of [true, false]) test(`${mac ? 'Mac' : 'Windows'} menu has the needed items, and takes no keys from the other computer`, () => {
  const ran = [], items = flat(menuTemplate(mac, (a) => ran.push(a)));
  for (const i of items) { assert.equal(i.accelerator, undefined); assert.ok(!['reload', 'forceReload', 'toggleDevTools', 'close'].includes(i.role), i.role); i.click?.(); }
  for (const a of ['about', 'check', 'connect', 'open-folder', 'change-folder', 'close', 'help', 'source', 'report', 'log']) assert.equal(ran.filter((x) => x === a).length, 1, a);
  assert.equal(items.filter((i) => i.role === 'quit').length, 1);
  assert.equal(items.find((i) => i.id === 'about').menu, mac ? 'LinkMyScreen' : 'Help');
});
