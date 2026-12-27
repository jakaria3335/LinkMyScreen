// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { Tunnel, pack, unpack } from '../dist/test/lib.mjs';
test('packets come out of a tunnel message as they went in', () => { const l = [Buffer.from('a'), Buffer.alloc(1200, 5), Buffer.from('xyz')]; assert.deepEqual(unpack(pack(l)).map((b) => Buffer.from(b)), l); });
test('a cut or damaged tunnel message never reads past its end', () => { const m = pack([Buffer.from('hello'), Buffer.from('world')]); assert.equal(unpack(m.subarray(0, m.length - 1)).length, 1); assert.equal(unpack(Buffer.from([255, 255, 1])).length, 0); assert.equal(unpack(Buffer.from([0])).length, 0); });
test('data that arrives while the tunnel closes is ignored', async () => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }); await once(wss, 'listening');
  let far; wss.on('connection', (ws) => { far = ws; ws.on('error', () => {}); });
  const errors = [], hook = (e) => errors.push(String(e)); process.on('uncaughtException', hook);
  const t = new Tunnel(`http://127.0.0.1:${wss.address().port}`, '123456789', 'a'.repeat(32), 'host'), door = await t.open();
  const rtc = dgram.createSocket('udp4'); await new Promise((r) => rtc.bind(0, door.ip, r));
  const got = once(rtc, 'message'); rtc.send('hi', door.port, door.ip); await once(far, 'message');
  far.send(pack([Buffer.from('yes')])); assert.equal(String((await got)[0]), 'yes');
  t.close(); for (let i = 0; i < 200; i++) far.send(pack([Buffer.alloc(1000)]));
  await new Promise((r) => setTimeout(r, 300)); process.off('uncaughtException', hook);
  rtc.close(); for (const c of wss.clients) c.terminate(); wss.close(); assert.deepEqual(errors, []);
});
