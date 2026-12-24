// Talk to COSMOS running on a VMK180, over Ethernet when the cable is there and JTAG otherwise.
// This file holds the JTAG side. Memory layout: hardware/board/sw/shared.h.
// SPDX-License-Identifier: Apache-2.0
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE = 0x40000000, POS = 0x41000000, VEL = 0x41400000, ACC = 0x41800000, BANK = 0x200000, SHARED = 0x1f0;
const MAGIC = 0x434f534d;
export const CORES = ['Cortex-A72 #0', 'Cortex-A72 #1', 'Cortex-R5F #0', 'Cortex-R5F #1'];
export const STATUS = ['ok', 'invalid input', 'rejected by the kernel', 'stopped by the watchdog', 'no bodies loaded', 'unknown command'];
export const CMD = { load: 1, step: 2, audit: 3, watchdog: 4 };
const AMD = process.env.AMD_RELEASE ?? 'C:/AMD/2026.2';

export function parse(data) {                            // the shared block as an object
  const v = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data), u = o => v.getUint32(o, true), d = o => v.getFloat64(o, true), t = o => Number(v.getBigUint64(o, true)), d3 = o => [d(o), d(o + 8), d(o + 16)];
  return {
    seq: u(0), done: u(0x40), status: u(0x44), kernelRc: u(0x48), kernelCalls: u(0x4c), kernelTicks: t(0x50), totalTicks: t(0x58), tickHz: u(0x60), bodies: u(0x64), busy: u(0x68), totalSteps: u(0x6c),
    image: { pipelines: u(0x70), kernels: u(0x74), mhz: u(0x78), nmax: u(0x7c) || 16384 }, temperature: { now: v.getFloat32(0x1e4, true), highest: v.getFloat32(0x1e8, true) }, front: u(0x1ec),
    audit: { done: u(0x80), n: u(0x84), max: d(0x88), rms: d(0x90), potential: d(0x98), referenceTicks: t(0xa0), neonTicks: t(0xa8), neonRms: d(0xb0), targets: u(0xb8) }, auditReq: u(0xc0),
    watchdog: { trip: u(0xd0), trips: u(0xd4), longestCycles: u(0xd8), leds: u(0xdc) },
    telemetry: { done: u(0xe0), cycles: u(0xe4), kinetic: d(0xe8), momentum: d3(0xf0), angular: d3(0x108), com: d3(0x120), mass: d(0x138) },
    cores: CORES.map((name, k) => { const o = 0x150 + 32 * k; return { name, alive: u(o) === MAGIC, id: '0x' + u(o + 4).toString(16).toUpperCase(), beat: u(o + 8), fault: u(o + 12), faultPc: '0x' + t(o + 16).toString(16) }; }),
    network: { mbps: u(0x1d0), port: u(0x1d4), received: u(0x1d8), sent: u(0x1dc), errors: u(0x1e0) },
  };
}

export class Board {
  link = 'JTAG';
  // link: 'ethernet', 'jtag', or 'auto' to try Ethernet first.
  static async open(link = 'auto') {
    if (link !== 'jtag') { const { EthernetBoard } = await import('./ethernet.js'), e = await EthernetBoard.find(); if (e) return e; if (link === 'ethernet') throw new Error('no answer from the board over Ethernet'); }
    const b = new Board(); b.dir = mkdtempSync(join(tmpdir(), 'cosmos-board-')); b.queue = Promise.resolve(); b.count = 0;
    const script = fileURLToPath(new URL('../hardware/board/bridge.tcl', import.meta.url));
    b.proc = spawn(`"${AMD}/Vitis/bin/xsdb.bat"`, ['-no-ini', `"${script}"`], { shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const port = await new Promise((ok, no) => {
      let s = ''; const t = setTimeout(() => no(new Error('no answer from xsdb')), 60000);
      const read = d => { s += d; const m = s.match(/PORT (\d+)/), f = s.match(/FATAL (.*)/); if (m || f) { clearTimeout(t); m ? ok(+m[1]) : no(new Error(f[1])); } };
      b.proc.stdout.on('data', read); b.proc.stderr.on('data', read); b.proc.on('exit', () => no(new Error('xsdb exited: ' + s.slice(-300))));
    });
    b.sock = connect(port, '127.0.0.1'); b.sock.setNoDelay(true); b.waiting = []; let text = '';
    b.sock.on('data', d => { text += d; let i; while ((i = text.indexOf('\n')) >= 0) { const l = text.slice(0, i); text = text.slice(i + 1); const w = b.waiting.shift(); if (w) l === 'ok' ? w.ok() : w.no(new Error(l)); } });
    b.sock.on('close', () => { b.closed = true; for (const w of b.waiting.splice(0)) w.no(new Error('JTAG bridge closed')); });
    b.sock.on('error', () => {});
    await new Promise(r => b.sock.once('connect', r));
    try { await b.state(); } catch (e) { b.close(); throw e; }
    return b;
  }
  #ask(line) { if (this.closed) return Promise.reject(new Error('JTAG bridge closed')); return new Promise((ok, no) => { this.waiting.push({ ok, no }); this.sock.write(line + '\n'); }); }
  #file() { return join(this.dir, `t${this.count++ % 8}.bin`).replaceAll('\\', '/'); }
  async read(addr, bytes) { const f = this.#file(); await this.#ask(`r 0x${addr.toString(16)} ${bytes / 4} ${f}`); const d = readFileSync(f); return d.buffer.slice(d.byteOffset, d.byteOffset + bytes); }
  async write(addr, view) { const f = this.#file(); writeFileSync(f, new Uint8Array(view.buffer, view.byteOffset, view.byteLength)); await this.#ask(`w 0x${addr.toString(16)} ${view.byteLength / 4} ${f}`); }

  async state() { const s = parse(await this.read(BASE, SHARED)); s.link = this.link; return s; }
  // Commands run one at a time; `prepare` runs just before, when no other command can touch the memory. The sequence number is written last, after the parameters.
  command(cmd, { n = 0, steps = 0, eps = 0, G = 0, dt = 0 } = {}, timeout = 60000, prepare) {
    const run = async () => {
      await prepare?.();
      const a = new ArrayBuffer(28), u = new Uint32Array(a), f = new Float32Array(a);
      u.set([0, cmd, n, steps]); f.set([eps * eps, G, dt], 4);
      await this.write(BASE + 4, new Uint32Array(a, 4));
      const seq = ((await this.state()).seq + 1) >>> 0; await this.write(BASE, Uint32Array.of(seq));   // another client may have used the board
      for (const end = Date.now() + timeout; ;) {
        const s = await this.state(), dead = s.cores.find(c => c.fault);
        if (dead) throw new Error(`${dead.name} faulted at ${dead.faultPc}`);
        if (s.done === seq) return s;
        if (Date.now() > end) throw new Error('the board did not finish in time');
      }
    };
    const p = this.queue.then(run); this.queue = p.catch(() => {}); return p;
  }
  async load({ pos, vel, G, eps }) { this.params = { G, eps, n: pos.length / 4 }; return this.command(CMD.load, this.params, 60000, async () => { await this.write(POS, pos); await this.write(VEL, vel); }); }
  step(steps, dt) { return this.command(CMD.step, { ...this.params, steps, dt }); }
  audit() { return this.command(CMD.audit, this.params, 300000); }
  async #latest(addr, n) { return new Float32Array(await this.read(addr + BANK * (await this.state()).front, 16 * n)); }
  positions(n = this.params.n) { return this.#latest(POS, n); }
  velocities(n = this.params.n) { return this.#latest(VEL, n); }
  accelerations(n = this.params.n) { return this.read(ACC, 16 * n).then(b => new Float32Array(b)); }
  async close() {
    if (this.sock && !this.closed) this.sock.end('q\n');
    await new Promise(r => { if (this.proc.exitCode !== null) return r(); const t = setTimeout(r, 4000); this.proc.once('exit', () => { clearTimeout(t); r(); }); });
    try { rmSync(this.dir, { recursive: true, force: true }); } catch { /* xsdb may still hold a file */ }
  }
}
