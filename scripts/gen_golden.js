// Write FP32 inputs and double-precision reference outputs for the HLS testbench.
// SPDX-License-Identifier: Apache-2.0
import { writeFileSync, mkdirSync } from 'node:fs';
import { directForces } from '../engine/physics/gravity.js';
import { rng } from '../engine/physics/random.js';

const dir = new URL('../hardware/testbench/golden/', import.meta.url);
mkdirSync(dir, { recursive: true });
function emit(name, n, eps2, G, body) {
  const pos = new Float32Array(4 * n), acc = new Float64Array(4 * n);
  for (let i = 0; i < n; i++) pos.set(body(i), 4 * i);
  eps2 = Math.fround(eps2); G = Math.fround(G);
  directForces(pos, acc, { G, eps: Math.sqrt(eps2) });
  const rows = [`${n} ${eps2} ${G}`];
  for (let i = 0; i < 4 * n; i += 4) rows.push([...pos.subarray(i, i + 4), acc[i], acc[i + 1], acc[i + 2]].join(' '));
  writeFileSync(new URL(name + '.txt', dir), rows.join('\n') + '\n');
}
let r = rng(1);
emit('two_body', 2, 1e-6, 1, i => [[-0.5, 0, 0, 1], [0.5, 0, 0, 2]][i]);
emit('single', 1, 0.01, 1, () => [3, -2, 1, 5]);
emit('uniform_131', 131, 0.0025, 1, () => [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1), r.range(0, 1)]);
emit('plummer_512', 512, 0.01, 6.5, () => { const R = 1 / Math.sqrt((0.99 * r() + 0.005) ** (-2 / 3) - 1), d = r.dir(); return [...d.map(v => v * R), 1 / 512]; });
emit('mass_ratio_257', 257, 0.04, 1, i => i ? [r.normal() * 8, r.normal() * 8, r.normal(), 1e-6] : [0, 0, 0, 1e6]);
emit('coincident_64', 64, 0.01, 1, i => i < 32 ? [1, 1, 1, 1] : [r.range(-2, 2), 0, 0, i % 2]);
emit('zero_mass_40', 40, 0.01, 1, () => [r.normal(), r.normal(), r.normal(), 0]);
console.log('golden vectors written');
