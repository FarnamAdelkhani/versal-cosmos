// Measure every desktop backend and write results.json / results.csv.
// Usage: node benchmarks/run.js   SPDX-License-Identifier: Apache-2.0
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { open } from '../scripts/browser.js';
import { createScenario } from '../engine/scenarios/scenarios.js';
import { directForces } from '../engine/physics/gravity.js';
import { BarnesHut } from '../engine/physics/barneshut.js';

const rows = [], median = a => a.sort((x, y) => x - y)[a.length >> 1];
const add = (backend, n, ms, samples, extra = {}) => { const r = { backend, exact: backend !== 'cpu-barnes-hut-0.6', n, ms_per_force_eval: +ms.toFixed(4), interactions_per_s: Math.round((extra.work ?? n * n) / ms * 1000), samples, rms_error: extra.rms ?? null }; rows.push(r); console.log(`${backend.padEnd(20)} n=${String(n).padStart(6)}  ${ms.toFixed(3).padStart(9)} ms  ${(r.interactions_per_s / 1e9).toFixed(3)} G/s`); };

const page = await open('/app/?manual&n=512&bare', { width: 640, height: 360 });
let device;
try {
  await page.until('!!window.cosmos');
  device = await page.eval('(async () => { const a = await navigator.gpu.requestAdapter({powerPreference:"high-performance"}); return [a.info.vendor, a.info.architecture, a.info.description].filter(Boolean).join(" "); })()');
  for (const n of [1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072]) {
    const s = await page.eval(`(async () => { const { GpuGravity } = await import('/engine/compute/webgpu.js'), { createScenario } = await import('/engine/scenarios/scenarios.js');
      const d = cosmos.device, s = createScenario('collision', ${n}), g = await GpuGravity.create(d, ${n}); g.upload(s.pos, s.vel); g.configure({ ...s, mcap: 1 });
      const k = Math.max(1, Math.min(400, Math.round(6e9 / ${n} ** 2))), t = [];
      for (let i = 0; i < 9; i++) { const e = d.createCommandEncoder(), c = e.beginComputePass(); for (let j = 0; j < k; j++) g.encodeForces(c); c.end(); const a = performance.now(); d.queue.submit([e.finish()]); await d.queue.onSubmittedWorkDone(); if (i > 1) t.push((performance.now() - a) / k); }
      g.destroy(); return t; })()`);
    add('webgpu-exact-fp32', n, median(s), s.length);
  }
} finally { await page.close(); }
const time = f => { f(); const t = []; for (let i = 0; i < 5; i++) { const a = performance.now(); f(); t.push(performance.now() - a); } return median(t); };
for (const n of [1024, 2048, 4096, 8192, 16384]) {
  const s = createScenario('collision', n), acc = new Float64Array(4 * n), ref = new Float64Array(4 * n), bh = new BarnesHut(0.6);
  if (n <= 8192) add('cpu-exact-fp64', n, time(() => directForces(s.pos, ref, s)), 5); else directForces(s.pos, ref, s);
  const ms = time(() => bh.forces(s.pos, acc, s)); let e = 0;
  for (let i = 0; i < 4 * n; i += 4) e += ((acc[i] - ref[i]) ** 2 + (acc[i + 1] - ref[i + 1]) ** 2 + (acc[i + 2] - ref[i + 2]) ** 2) / (ref[i] ** 2 + ref[i + 1] ** 2 + ref[i + 2] ** 2);
  add('cpu-barnes-hut-0.6', n, ms, 5, { work: bh.interactions, rms: +Math.sqrt(e / n).toExponential(3) });
}
const out = { date: new Date().toISOString(), platform: { note: 'Desktop measurements. Not VMK180 hardware.', cpu: os.cpus()[0].model.trim(), gpu_adapter: device, os: `${os.type()} ${os.release()}`, node: process.version, cpu_backend: 'single-threaded JavaScript' }, scenario: 'collision', timing: 'median wall time of one force evaluation', results: rows };
writeFileSync(new URL('results.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
const keys = Object.keys(rows[0]); writeFileSync(new URL('results.csv', import.meta.url), [keys.join(','), ...rows.map(r => keys.map(k => r[k] ?? '').join(','))].join('\n') + '\n');
