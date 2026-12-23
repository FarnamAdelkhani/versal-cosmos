// Talk to COSMOS on a VMK180 over a direct Ethernet cable. Board side: hardware/board/sw/net.h.
// UDP can lose packets, so every request is repeated until it is answered, and the board never runs a repeat twice.
// SPDX-License-Identifier: Apache-2.0
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { randomInt } from 'node:crypto';
import { BANK, Board, CMD, POS, VEL, parse } from './board.js';

const PORT = 47777, MAGIC = 0x544e5343, CHUNK = 1440, OP = { state: 1, write: 2, read: 3, run: 4 };
const ADDRESS = process.env.COSMOS_BOARD ?? '169.254.77.180';

export class EthernetBoard extends Board {
  // Looks for the board from each address of this PC on the board's network. Returns null when nothing answers.
  static async find(wait = 1000) {
    const locals = Object.values(networkInterfaces()).flat().filter(i => i.family === 'IPv4' && i.address.split('.', 2).join() === ADDRESS.split('.', 2).join()).map(i => i.address);
    const tries = await Promise.all(locals.map(async address => {
      const b = new EthernetBoard();
      try { await b.#bind(address); b.local = address; await b.state(wait); return b; } catch { b.close(); return null; }
    }));
    const [first, ...rest] = tries.filter(Boolean); for (const b of rest) b.close();
    return first ?? null;
  }
  link = 'Ethernet'; resent = 0; pending = new Map(); id = randomInt(1, 2 ** 30); queue = Promise.resolve(); snapshot = Promise.resolve();
  drop = null;                                           // tests set this to lose packets on purpose
  async #bind(address) {
    const s = this.sock = createSocket('udp4');
    s.on('message', m => { if (this.drop?.() || m.length < 16 || m.readUInt32LE(0) !== MAGIC) return; this.pending.get(m.readUInt32LE(8))?.(m.readUInt32LE(4) & 0x7f, m.readUInt32LE(12), m.subarray(16)); });
    await new Promise((ok, no) => { s.once('error', no); s.bind({ address, port: 0 }, ok); });
    s.on('error', () => {}); s.setRecvBufferSize(8 << 20); s.setSendBufferSize(4 << 20);
    await new Promise((ok, no) => s.connect(PORT, ADDRESS, e => e ? no(e) : ok()));
  }
  // Send a request, and again after each quiet spell, until `take` says the reply is complete. `again` may replace
  // the plain repeat; it can end the wait by returning true or throwing.
  #request(op, addr, body, take, { quiet = 40, timeout = 3000, again } = {}) {
    if (this.closed) return Promise.reject(new Error('Ethernet link closed'));
    const id = this.id = (this.id + 1) >>> 0;
    const send = (a, d) => { const h = Buffer.alloc(16); h.writeUInt32LE(MAGIC, 0); h.writeUInt32LE(op, 4); h.writeUInt32LE(id, 8); h.writeUInt32LE(a, 12); if (!this.drop?.()) this.sock.send(d ? [h, d] : h, () => {}); };
    return new Promise((ok, no) => {
      let last = performance.now(); const start = last;
      const end = (f, v) => { clearInterval(timer); this.pending.delete(id); f(v); };
      const timer = setInterval(() => {
        const t = performance.now(); if (t - last < (typeof quiet === 'function' ? quiet() : quiet)) return;
        if (t - start > timeout) { end(no, new Error('no answer from the board over Ethernet')); return this.close(); }
        last = t; this.resent++;
        try { if (again) { if (again(send) === true) end(ok, true); } else send(addr, body); } catch (e) { end(no, e); }
      }, 10);
      this.pending.set(id, (o, a, d) => { last = performance.now(); const r = take(o, a, d); if (r) end(ok, r); });
      send(addr, body);
    });
  }
  async state(timeout = 3000) {
    const s = await this.#request(OP.state, 0, null, (o, a, d) => o === OP.state && parse(d), { timeout }); s.link = this.link; return s;
  }
  #collector(addr, bytes) {
    const data = Buffer.from(new ArrayBuffer(bytes)), have = new Uint8Array(Math.ceil(bytes / CHUNK)); let left = have.length;
    return {
      data, get done() { return !left; },
      put(a, d) { const o = a - addr, k = o / CHUNK; if (o < 0 || !Number.isInteger(k) || k >= have.length || d.length !== Math.min(CHUNK, bytes - o)) return; if (!have[k]) { have[k] = 1; left--; d.copy(data, o); } },
      gaps() { const g = []; for (let k = 0; k < have.length; k++) if (!have[k]) { let e = k; while (e < have.length && !have[e]) e++; g.push([addr + k * CHUNK, Math.min(e * CHUNK, bytes) - k * CHUNK]); k = e; } return g; },
    };
  }
  async #fill(c, bank = 0) {                             // ask for whatever a collector is still missing
    const size = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, ask = send => { for (const [a, n] of c.gaps()) send(a + bank, size(n)); };
    if (!c.done) { const [a, n] = c.gaps()[0]; await this.#request(OP.read, a + bank, size(n), (o, at, d) => { if (o === OP.read) c.put(at - bank, d); return c.done; }, { quiet: 20, again: ask }); }
    return c.data;
  }
  async read(addr, bytes) { return (await this.#fill(this.#collector(addr, bytes))).buffer; }
  async write(addr, view) {
    const all = Buffer.from(view.buffer, view.byteOffset, view.byteLength); let at = 0;
    const lane = async () => { while (at < all.length) { const o = at; at += CHUNK; await this.#request(OP.write, addr + o, all.subarray(o, o + CHUNK), op => op === OP.write); } };
    await Promise.all(Array.from({ length: 32 }, lane));   // at most 32 packets in flight; the board has room for 256
  }
  // A step's snapshot arrives after its result. The next command may start in between: the board keeps two snapshots,
  // so command k + 2 waits only for the result of k + 1 and the snapshot of k.
  command(cmd, { n = 0, steps = 0, eps = 0, G = 0, dt = 0 } = {}, timeout = 60000, prepare) {
    const want = cmd === CMD.step ? n : 0, before = this.snapshot, turn = Promise.withResolvers();
    const run = async () => {
      if (!want) await before;
      await prepare?.();
      const body = Buffer.alloc(28), pos = this.#collector(POS, 16 * want), vel = this.#collector(VEL, 16 * want); let state = null, failure = null;
      [cmd, n, steps].forEach((v, k) => body.writeUInt32LE(v, 4 * k)); [eps * eps, G, dt].forEach((v, k) => body.writeFloatLE(v, 12 + 4 * k)); body.writeUInt32LE(want ? 3 : 0, 24);
      const watch = setInterval(() => this.state().then(s => { const c = s.cores.find(c => c.fault); if (c) failure = `${c.name} faulted at ${c.faultPc}`; }, e => { failure = e.message; }), 1000);
      try {
        await this.#request(OP.run, 0, body, (o, a, d) => {
          if (o === OP.run) { if (!state) { state = parse(d); before.then(turn.resolve); } }
          else if (o === OP.read) { a &= ~BANK; (a >= VEL ? vel : pos).put(a, d); }
          return state && (state.status || (pos.done && vel.done));
        }, { quiet: () => state ? 5 : 100, timeout, again: send => { if (state) return true; if (failure) throw new Error(failure); send(0, body); } });   // lost packets are fetched below
      } finally { clearInterval(watch); }
      state.link = this.link;
      if (want && !state.status) {
        const bank = BANK * state.front, seen = { pos: new Float32Array((await this.#fill(pos, bank)).buffer), vel: new Float32Array((await this.#fill(vel, bank)).buffer) };
        Object.defineProperty(state, 'snapshot', { value: seen });      // not enumerable, so it stays out of JSON
      }
      return state;
    };
    const p = this.queue.then(run); this.queue = turn.promise; this.snapshot = p.catch(() => {}).then(() => { turn.resolve(); }); return p;
  }
  async close() { this.closed = true; try { this.sock?.close(); } catch { /* already closed */ } }
}
