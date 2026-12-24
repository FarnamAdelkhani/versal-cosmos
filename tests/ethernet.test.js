// The Ethernet client against a software board on loopback that loses, repeats and delays packets.
// hardware/board/validate.js tests the real link. SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
process.env.COSMOS_BOARD = '127.0.0.1';
const { EthernetBoard } = await import('../scripts/ethernet.js'), { BANK, POS, VEL, SHARED, CMD } = await import('../scripts/board.js');

let seed = 7; const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
async function fake(loss) {                              // same rules as hardware/board/sw/net.h
  const ram = Buffer.alloc(0xa00000), shared = Buffer.alloc(SHARED), s = createSocket('udp4'); let job = {}, runs = 0;
  s.on('message', (m, r) => {
    if (random() < loss) return;
    const [, op, id, addr] = [0, 4, 8, 12].map(o => m.readUInt32LE(o)), body = m.subarray(16);
    const send = (o, a, d) => { for (let k = random() < loss ? 2 : 1; k--;) if (random() >= loss) { const h = Buffer.alloc(16); [0x544e5343, o | 128, id, a].forEach((v, i) => h.writeUInt32LE(v >>> 0, 4 * i)); s.send([h, d], r.port, r.address, () => {}); } };
    const range = (a, n) => { for (let o = 0; o < n; o += 1440) send(3, a + o, Buffer.from(ram.subarray(a - POS + o, a - POS + Math.min(n, o + 1440)))); };
    if (op === 1) send(1, 0, shared);
    if (op === 2) { body.copy(ram, addr - POS); send(2, addr, Buffer.alloc(0)); }
    if (op === 3) range(addr, body.readUInt32LE(0));
    if (op === 4) {
      if (job.port === r.port && id <= job.id) { if (id === job.id) send(4, 0, shared); return; }
      job = { port: r.port, id }; runs++; const n = body.readUInt32LE(4), steps = body.readUInt32LE(8);
      if (body.readUInt32LE(0) === CMD.step) { shared.writeUInt32LE(shared.readUInt32LE(0x6c) + steps, 0x6c); }
      const front = body.readUInt32LE(0) === CMD.step ? shared.readUInt32LE(0x1ec) ^ 1 : 0; shared.writeUInt32LE(front, 0x1ec);
      if (body.readUInt32LE(0) === CMD.step) { ram.copy(ram, BANK * front, BANK * (front ^ 1), BANK * (front ^ 1) + 16 * n); ram.copy(ram, VEL - POS + BANK * front, VEL - POS + BANK * (front ^ 1), VEL - POS + BANK * (front ^ 1) + 16 * n); for (let i = 0; i < 4 * n; i++) ram.writeFloatLE(ram.readFloatLE(BANK * front + 4 * i) + steps, BANK * front + 4 * i); }
      send(4, 0, shared); if (body.readUInt32LE(24)) { range(POS + BANK * front, 16 * n); range(VEL + BANK * front, 16 * n); }
    }
  });
  s.on('error', () => {}); await new Promise(r => s.bind(47777, '127.0.0.1', r));
  return { close: () => s.close(), runs: () => runs };
}
for (const loss of [0, 0.15]) test(`commands run once and data arrives intact with ${loss * 100}% loss`, async () => {
  const f = await fake(loss), b = await EthernetBoard.find(); assert.ok(b);
  try {
    const n = 3000, pos = Float32Array.from({ length: 4 * n }, (_, i) => i % 1000), vel = pos.map(x => -x); await b.load({ pos, vel, G: 1, eps: 0.1 });
    let s; for (let i = 0; i < 10; i++) s = await b.step(3, 0.01);
    assert.equal(s.totalSteps, 30); assert.equal(f.runs(), 11); assert.equal(s.link, 'Ethernet');
    assert.deepEqual(await b.positions(), pos.map(x => x + 30)); assert.deepEqual(await b.velocities(), vel); assert.deepEqual(new Float32Array(await b.read(POS, 16 * n)), pos.map(x => x + 30));
    if (!loss) assert.equal(b.resent, 0);              // one snapshot at a time fits any receive buffer; five at once may not on Linux, and are then repeated
    const five = await Promise.all([1, 2, 3, 4, 5].map(k => b.step(k, 0.01)));      // overlapping requests keep their order and their own snapshots
    let sum = 30; five.forEach((s, k) => { sum += k + 1; assert.equal(s.totalSteps, sum); assert.deepEqual(s.snapshot.pos, pos.map(x => x + sum)); assert.deepEqual(s.snapshot.vel, vel); });
    const late = b.step(1, 0.01), again = b.load({ pos: vel, vel: pos, G: 1, eps: 0.1 }); await late; await again; assert.deepEqual(await b.positions(), vel);
    if (loss) assert.ok(b.resent > 0);
  } finally { await b.close(); f.close(); }
});
test('a missing board is reported, not waited for', async () => { assert.equal(await EthernetBoard.find(200), null); });
