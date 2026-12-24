// Exercise every processor and the FPGA kernel on a real VMK180, then write hardware/board/results.json.
// Load the board first: .\hardware\board\board.ps1 load -PE <n>. Usage: node hardware/board/validate.js [ethernet|jtag]
// SPDX-License-Identifier: Apache-2.0
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Board, CMD, STATUS } from '../../scripts/board.js';
import { createScenario } from '../../engine/scenarios/scenarios.js';
import { directForces, leapfrog, diagnostics } from '../../engine/physics/gravity.js';

const checks = [], out = { board: 'VMK180 (XCVM1802)', date: new Date().toLocaleDateString('sv') };
const check = (name, ok, detail) => { checks.push({ name, pass: !!ok, detail }); console.log(ok ? 'PASS' : 'FAIL', name + ':', detail); };
const model = (n, pe, kernels) => {                       // benchmarks/model.py: clocks for one force pass, with its board memory cost
  const tile = pe / kernels * 8, passes = Math.ceil(Math.ceil(n / tile) / kernels), last = Math.floor((n - 1) / 256) * 256;
  return 120 + 2 * n + passes * (2 * tile + 8 * Math.max(n, last && last + Math.ceil((128 + tile) / 8)) + 137);
};
const fp32Rms = ({ pos: p, G, eps, n }, targets) => {             // error that FP32 sums over blocks of 256 sources should give, emulated in software
  const f = Math.fround, e2 = f(eps * eps), g = f(G); let sum = 0;
  for (let i = 0; i < 4 * n; i += 4 * Math.ceil(n / targets)) {
    let a = 0, b = 0, c = 0, ta = 0, tb = 0, tc = 0, A = 0, B = 0, C = 0;
    for (let j = 0; j < 4 * n; j += 4) {
      const X = p[j] - p[i], Y = p[j + 1] - p[i + 1], Z = p[j + 2] - p[i + 2], x = f(X), y = f(Y), z = f(Z), r = f(f(f(e2 + x * x) + y * y) + z * z), k = f(p[j + 3] * f(r ** -1.5));
      a = f(a + x * k); b = f(b + y * k); c = f(c + z * k); if (j % 1024 === 1020 || j === 4 * n - 4) { ta = f(ta + a); tb = f(tb + b); tc = f(tc + c); a = b = c = 0; } const R = X * X + Y * Y + Z * Z + e2, K = p[j + 3] / (R * Math.sqrt(R)); A += X * K; B += Y * K; C += Z * K;
    }
    A *= g; B *= g; C *= g; sum += ((f(ta * g) - A) ** 2 + (f(tb * g) - B) ** 2 + (f(tc * g) - C) ** 2) / (A * A + B * B + C * C);
  }
  return Math.sqrt(sum / targets);
};
const worst = (pos, a, ref, eps2, G) => {                // per-body error relative to sum_j |a_ij|, as in hardware/testbench/tb_cosmos.cpp
  let w = 0;
  for (let i = 0; i < pos.length; i += 4) {
    let scale = 0;
    for (let j = 0; j < pos.length; j += 4) { const x = pos[j] - pos[i], y = pos[j + 1] - pos[i + 1], z = pos[j + 2] - pos[i + 2], r2 = x * x + y * y + z * z; scale += pos[j + 3] * Math.sqrt(r2) / (r2 + eps2) ** 1.5; }
    const e = Math.hypot(a[i] - ref[i], a[i + 1] - ref[i + 1], a[i + 2] - ref[i + 2]); scale *= G; w = Math.max(w, scale ? e / scale : e ? Infinity : 0);
  }
  return w;
};
const zeros = n => new Float32Array(4 * n);

const b = await Board.open(process.argv[2]); out.link = b.link; console.log(`Connected over ${b.link}`);
try {
  const s0 = await b.state(), { pipelines: pe, kernels, mhz: MHZ } = s0.image; Object.assign(out, { pe, kernels, kernel_mhz: MHZ }); console.log(`${pe} pipelines in ${kernels} kernel(s) at ${MHZ} MHz`); await new Promise(r => setTimeout(r, 1200)); const s1 = await b.state();
  s1.cores.forEach((c, k) => check(`${c.name} runs`, c.alive && c.beat !== s0.cores[k].beat && !c.fault, `ID ${c.id}, heartbeat ${s0.cores[k].beat} to ${c.beat}`));

  const dir = new URL('../testbench/golden/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const [head, ...rows] = readFileSync(new URL(f, dir), 'utf8').trim().split('\n').map(l => l.split(' ').map(Number)), n = head[0];
    const pos = new Float32Array(rows.flatMap(r => r.slice(0, 4))), ref = rows.flatMap(r => [...r.slice(4), 0]);
    const s = await b.load({ pos, vel: zeros(n), G: head[2], eps: Math.sqrt(head[1]) }), e = s.status ? NaN : worst(pos, await b.accelerations(), ref, head[1], head[2]);
    check(`FPGA forces, ${f.slice(0, -4)}`, e < 4e-6, s.status ? STATUS[s.status] : `max error ${e.toExponential(2)} against FP64`);
  }

  out.kernel = [];
  for (const n of [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]) {
    const sc = createScenario('collision', n, 1); await b.load(sc);
    const s = await b.step(n > 32768 ? 10 : 40, 1e-4); if (s.status) { check(`kernel timing, ${n} bodies`, false, STATUS[s.status]); continue; }
    const ms = s.kernelTicks / s.kernelCalls / s.tickHz * 1e3, cyc = ms * MHZ * 1e3;
    const row = { bodies: n, kernel_ms: +ms.toFixed(4), cycles: Math.round(cyc), model_cycles: model(n, pe, kernels), step_ms: +(s.totalTicks / s.kernelCalls / s.tickHz * 1e3).toFixed(4), ginteractions_per_s: +(n * n / ms / 1e6).toFixed(2) };
    out.kernel.push(row); check(`kernel timing, ${n} bodies`, Math.abs(cyc / row.model_cycles - 1) < 0.03, `${row.kernel_ms} ms, ${row.cycles} cycles (model ${row.model_cycles}), step ${row.step_ms} ms, ${row.ginteractions_per_s} G interactions/s`);
  }

  out.audit = [];
  for (const n of [1024, 4096, 8192, 65536]) {
    const sc = createScenario('collision', n, 2); await b.load(sc);
    const t = performance.now(), s = await b.audit(), wall = performance.now() - t, a = s.audit;
    const neon = a.neonTicks / s.tickHz * 1e3, fp64 = a.referenceTicks / s.tickHz * 1e3, board = s.totalTicks / s.tickHz * 1e3, expected = fp32Rms(sc, a.targets);
    out.audit.push({ bodies: n, audited: a.targets, max_error: a.max, rms_error: a.rms, emulated_rms_error: expected, neon_rms_error: a.neonRms, neon_fp32_ms: +neon.toFixed(3), fp64_ms: +fp64.toFixed(3) });
    check(`A72 #1 FP64 audit, ${n} bodies`, a.n === n && Math.abs(a.rms / expected - 1) < 0.05 && a.neonRms < 1e-4, `max ${a.max.toExponential(2)}, RMS ${a.rms.toExponential(2)} (FP32 emulation predicts ${expected.toExponential(2)}); NEON FP32 ${neon.toFixed(1)} ms with RMS ${a.neonRms.toExponential(2)}, FP64 ${fp64.toFixed(1)} ms`);
    if (n === 8192) { out.clock_check = { board_ms: +board.toFixed(1), host_ms: +wall.toFixed(1) }; check('board clock against host clock', Math.abs(board / wall - 1) < 0.03, `${board.toFixed(1)} ms on the board, ${wall.toFixed(1)} ms on the host`); }
  }

  const sc = createScenario('collision', 1024, 3), ref = { pos: Float64Array.from(sc.pos), vel: Float64Array.from(sc.vel), acc: new Float64Array(4096) };
  await b.load(sc); const forces = (p, a) => directForces(p, a, sc);
  const acc0 = new Float64Array(4096); forces(sc.pos, acc0); const d0 = diagnostics(sc.pos, sc.vel, acc0); forces(ref.pos, ref.acc);
  for (let i = 0; i < 100; i++) leapfrog(ref.pos, ref.vel, ref.acc, sc.dt, forces);
  let s = await b.step(100, sc.dt), p = await b.positions(), far = 0, size = 0;
  for (let i = 0; i < 4096; i += 4) { far = Math.max(far, Math.hypot(p[i] - ref.pos[i], p[i + 1] - ref.pos[i + 1], p[i + 2] - ref.pos[i + 2])); size = Math.max(size, Math.hypot(ref.pos[i], ref.pos[i + 1], ref.pos[i + 2])); }
  check('A72 #0 orbits against host FP64, 100 steps', far / size < 1e-3, `largest separation ${(far / size).toExponential(2)} of the system radius`);
  s = await b.step(900, sc.dt); p = await b.positions(); const v = await b.velocities(), acc1 = new Float64Array(4096); forces(p, acc1); const d1 = diagnostics(p, v, acc1);
  const drift = Math.abs(d1.energy / d0.energy - 1), dp = Math.hypot(...d1.momentum.map((c, i) => c - d0.momentum[i])) / d0.momentumScale;
  out.integration = { bodies: 1024, steps: s.totalSteps, energy_drift: drift, momentum_drift: dp };
  check('energy after 1,000 steps', drift < 5e-3 && dp < 1e-4, `energy drift ${drift.toExponential(2)}, momentum drift ${dp.toExponential(2)}`);
  await new Promise(r => setTimeout(r, 200)); const T = (await b.state()).telemetry;
  const rel = Math.max(Math.abs(T.kinetic / d1.kinetic - 1), Math.abs(T.mass / d1.mass - 1), ...T.momentum.map((c, i) => Math.abs(c - d1.momentum[i]) / d1.momentumScale));
  out.r5_diagnostics_ms = +(T.cycles / 6e5).toFixed(3);
  check('R5F #1 diagnostics against host', rel < 1e-9, `largest difference ${rel.toExponential(2)}, ${out.r5_diagnostics_ms} ms at a nominal 600 MHz`);

  if (b.link === 'Ethernet') {
    const median = async (k, f) => { const t = []; for (let i = 0; i < k; i++) { const a = performance.now(); await f(); t.push(performance.now() - a); } return +t.sort((x, y) => x - y)[k >> 1].toFixed(3); };
    out.ethernet = { round_trip_ms: await median(300, () => b.state()), steps: [] };
    for (const n of [1024, 4096, 8192, 16384, 32768, 65536]) {
      await b.load(createScenario('collision', n, 1)); let last; const ms = await median(n > 16384 ? 40 : 100, async () => { last = await b.step(1, 1e-4); });
      out.ethernet.steps.push({ bodies: n, step_and_snapshot_ms: ms, board_ms: +(last.totalTicks / last.tickHz * 1e3).toFixed(3) });
    }
    const net = (await b.state()).network; out.ethernet.mbps = net.mbps; out.ethernet.port = net.port; out.ethernet.frames = net.sent + net.received; out.ethernet.errors = net.errors;
    check('Ethernet link', net.mbps === 1000 && !net.errors, `round trip ${out.ethernet.round_trip_ms} ms; step with full snapshot ${out.ethernet.steps.map(r => `${r.step_and_snapshot_ms} ms at ${r.bodies}`).join(', ')}; ${out.ethernet.frames} frames, ${net.errors} errors`);

    const sc = createScenario('collision', 2048, 5), run = async () => { await b.load(sc); let s; for (let i = 0; i < 20; i++) s = await b.step(3, sc.dt); return { s, p: await b.positions(), v: await b.velocities() }; };
    const clean = await run(), before = b.resent; b.drop = () => Math.random() < 0.1; const lossy = await run(); b.drop = null;
    const same = (x, y) => Buffer.from(x.buffer).equals(Buffer.from(y.buffer));
    check('a tenth of packets lost', same(clean.p, lossy.p) && same(clean.v, lossy.v) && lossy.s.totalSteps === 60, `${b.resent - before} requests repeated, ${lossy.s.totalSteps} steps taken, results bit-identical`);

    const at = (await b.state()).seq, raw = (op, addr, body = Buffer.alloc(0)) => { const h = Buffer.alloc(16); [0x544e5343, op, 1, addr].forEach((v, k) => h.writeUInt32LE(v >>> 0, 4 * k)); return Buffer.concat([h, body]); }, size = n => { const x = Buffer.alloc(4); x.writeUInt32LE(n >>> 0); return x; };
    for (const m of [Buffer.alloc(0), Buffer.alloc(15), Buffer.alloc(1472, 255), raw(2, 0x40000000, Buffer.alloc(64)), raw(2, 0x4103fffc, Buffer.alloc(8)), raw(2, 0x41000002, Buffer.alloc(4)), raw(2, 0xa7000000, Buffer.alloc(4)), raw(3, 0x41000000, size(-4)), raw(3, 0x41000000, size(0)), raw(3, 0x100000, size(64)), raw(4, 0, Buffer.alloc(27)), raw(99, 0)]) b.sock.send(m);
    for (let i = 0; i < 2000; i++) b.sock.send(Buffer.from(Array.from({ length: i % 90 }, () => Math.random() * 256)));
    const s2 = await b.state();
    check('malformed packets are ignored', s2.seq === at && s2.cores.every(c => c.alive && !c.fault) && same(await b.read(0x41000000, 16 * 2048).then(x => new Float32Array(x)), clean.p), 'out-of-range, misaligned, truncated and random packets changed nothing');
  }

  const good = createScenario('collision', 256, 4), nan = good.pos.slice(); nan[5] = NaN;
  check('non-finite input is refused', (await b.load({ ...good, pos: nan })).status === 1, STATUS[1]);
  check('too many bodies are refused', (await b.command(CMD.load, { n: 65537, eps: 0.1, G: 1 })).status === 1, STATUS[1]);
  check('zero softening is refused by the FPGA', (await b.load({ ...good, eps: 0 })).status === 2, STATUS[2]);
  const trips = (await b.state()).watchdog.trips; s = await b.command(CMD.watchdog);
  out.watchdog_s = +(s.totalTicks / s.tickHz).toFixed(4);
  check('R5F #0 watchdog stops a stalled run', s.status === 3 && s.watchdog.trips === trips + 1, `after ${out.watchdog_s} s`);
  check('the board recovers after a trip', (await b.load(good)).status === 0, 'next load succeeded');
} catch (e) { check('session', false, e.message); } finally { await b.close(); }
out.checks = checks;
const file = new URL('results.json', import.meta.url); let all = {}; try { all = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first run */ }
all[`pe${out.pe}`] = out; writeFileSync(file, JSON.stringify(all, null, 1) + '\n');
const bad = checks.filter(c => !c.pass).length; console.log(bad ? `${bad} FAILED` : `ALL ${checks.length} PASSED`); process.exitCode = bad ? 1 : 0;
