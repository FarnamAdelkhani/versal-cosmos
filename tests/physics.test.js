// Physics tests. Tolerances are explained in docs/physics.md. SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { directForces, leapfrog, diagnostics, validate } from '../engine/physics/gravity.js';
import { BarnesHut } from '../engine/physics/barneshut.js';
import { createScenario, spawn, SCENARIOS } from '../engine/scenarios/scenarios.js';
import { rng } from '../engine/physics/random.js';

const P = { G: 1, eps: 0.05 };
const cloud = (n, seed = 3) => { const r = rng(seed), p = new Float64Array(4 * n), v = new Float64Array(4 * n); for (let i = 0; i < 4 * n; i += 4) { p.set([r.normal(), r.normal(), r.normal(), r() / n], i); v.set([r.normal() * 0.3, r.normal() * 0.3, r.normal() * 0.3, 0], i); } return [p, v]; };
const forces = (p, s = P) => { const a = new Float64Array(p.length); directForces(p, a, s); return a; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
function evolve(p, v, s, steps) { const a = forces(p, s), f = (q, b) => directForces(q, b, s), d0 = diagnostics(p, v, a); for (let i = 0; i < steps; i++) leapfrog(p, v, a, s.dt, f); return [d0, diagnostics(p, v, a)]; }

test('two bodies match the analytic softened acceleration', () => {
  const a = forces(Float64Array.of(0, 0, 0, 3, 2, 0, 0, 5)), k = (4 + 0.0025) ** -1.5;
  near(a[0], 5 * 2 * k, 1e-15); near(a[4], -3 * 2 * k, 1e-15); near(a[1], 0, 0); near(a[3], -5 / Math.sqrt(4.0025), 1e-15);
});
test('forces are symmetric: total m*a vanishes', () => {
  const [p] = cloud(300), a = forces(p);
  for (let k = 0; k < 3; k++) { let s = 0, m = 0; for (let i = 0; i < p.length; i += 4) { s += p[i + 3] * a[i + k]; m += Math.abs(p[i + 3] * a[i + k]); } near(s / m, 0, 1e-14); }
});
test('a circular orbit keeps its radius for 100 periods', () => {
  const s = { G: 1, eps: 1e-4, dt: 2 * Math.PI / 400 }, p = Float64Array.of(0, 0, 0, 1, 1, 0, 0, 0), v = Float64Array.of(0, 0, 0, 0, 0, 1, 0, 0), a = forces(p, s), f = (q, b) => directForces(q, b, s);
  for (let i = 0; i < 40000; i++) { leapfrog(p, v, a, s.dt, f); near(Math.hypot(p[4], p[5]), 1, 2e-4); }
});
test('leapfrog is second order and time reversible', () => {
  const x = dt => { const p = Float64Array.of(0, 0, 0, 1, 1, 0, 0, 0), v = Float64Array.of(0, 0, 0, 0, 0, 1.2, 0, 0); evolve(p, v, { G: 1, eps: 0.01, dt }, Math.round(3.2 / dt)); return p[4]; };
  const e1 = x(0.02) - x(0.01), e2 = x(0.01) - x(0.005); near(e1 / e2, 4, 0.2, 'convergence ratio');
  const [p, v] = cloud(40), q = p.slice(), s = { ...P, dt: 0.01 }; evolve(p, v, s, 100); evolve(p, v, { ...s, dt: -0.01 }, 100);
  for (let i = 0; i < p.length; i++) near(p[i], q[i], 1e-11);
});
test('momentum, angular momentum and energy are conserved', () => {
  const [p, v] = cloud(200), [a, b] = evolve(p, v, { ...P, dt: 0.002 }, 500);
  for (let k = 0; k < 3; k++) { near(b.momentum[k], a.momentum[k], 1e-14); near(b.angular[k], a.angular[k], 1e-14); }
  near((b.energy - a.energy) / a.energy, 0, 1e-4);
});
test('zero-mass bodies feel gravity and exert none', () => {
  const a = forces(Float64Array.of(0, 0, 0, 1, 1, 0, 0, 0)); near(Math.hypot(a[0], a[1], a[2]), 0, 0); assert.ok(a[4] < -0.9);
  const t = new BarnesHut(), b = new Float64Array(12); t.forces(new Float64Array(12), b, P); assert.ok(b.every(x => x === 0));
});
test('coincident bodies stay finite in both solvers', () => {
  const p = new Float64Array(4 * 50); for (let i = 0; i < 200; i += 4) p.set([1, 1, 1, 1], i);
  const a = forces(p), b = new Float64Array(200); new BarnesHut().forces(p, b, P);
  for (let i = 0; i < 200; i++) near(a[i], b[i], 1e-9); near(a[0], 0, 0);
});
test('extreme mass ratio: the light body orbits, the heavy one holds still', () => {
  const p = Float64Array.of(0, 0, 0, 1e9, 10, 0, 0, 1e-9), v = Float64Array.of(0, 0, 0, 0, 0, 1e4, 0, 0); evolve(p, v, { G: 1, eps: 0.01, dt: 1e-6 }, 10000);
  near(Math.hypot(p[4], p[5]), 10, 1e-3); near(Math.hypot(p[0], p[1]), 0, 1e-12);
});
test('Barnes-Hut error falls with theta and vanishes at theta 0', () => {
  const s = createScenario('collision', 2048), ref = forces(s.pos, s), rms = [];
  for (const th of [1e-9, 0.3, 0.6, 1]) {
    const a = new Float64Array(ref.length); new BarnesHut(th).forces(s.pos, a, s); let e = 0;
    for (let i = 0; i < a.length; i += 4) e += ((a[i] - ref[i]) ** 2 + (a[i + 1] - ref[i + 1]) ** 2 + (a[i + 2] - ref[i + 2]) ** 2) / (ref[i] ** 2 + ref[i + 1] ** 2 + ref[i + 2] ** 2);
    rms.push(Math.sqrt(e / 2048));
  }
  assert.ok(rms[0] < 1e-10 && rms[1] < rms[2] && rms[2] < rms[3], rms.join()); assert.ok(rms[2] < 0.01, `theta 0.6 rms ${rms[2]}`);
});
for (const { id } of SCENARIOS) test(`scenario ${id}: deterministic, valid, balanced, conserves energy`, () => {
  const s = createScenario(id, 512), t = createScenario(id, 512), u = createScenario(id, 512, 5);
  assert.deepEqual(s.pos, t.pos); assert.deepEqual(s.vel, t.vel); assert.notDeepEqual(s.pos, u.pos); validate(s.pos, s.vel, s);
  const p = Float64Array.from(s.pos), v = Float64Array.from(s.vel), [a, b] = evolve(p, v, s, 200);
  near(Math.hypot(...a.momentum) / a.momentumScale, 0, 1e-6); near((b.energy - a.energy) / a.energy, 0, 2e-3); assert.ok(p.every(Number.isFinite));
});
test('the globular cluster starts in virial equilibrium', () => { const s = createScenario('cluster', 4096), d = diagnostics(s.pos, s.vel, forces(s.pos, s)); near(2 * d.kinetic / -d.potential, 1, 0.05); });
test('sandbox objects are finite and carry their launch velocity', () => {
  for (const k of ['attractor', 'star', 'cloud', 'galaxy']) for (const G of [0, 1, 2]) { const b = spawn(k, [1, 2, 3], [4, 0, 0], G, 0.3, 9), d = diagnostics(b.pos, b.vel, new Float64Array(b.pos.length)); assert.ok(b.pos.every(Number.isFinite) && b.vel.every(Number.isFinite)); near(d.momentum[0] / d.mass, 4, 1.5); }
  assert.throws(() => spawn('nope', [0, 0, 0], [0, 0, 0], 1, 1, 1), RangeError);
});
test('invalid input is rejected', () => {
  const [p, v] = cloud(4), bad = (f, o = P) => { const q = p.slice(); f?.(q); assert.throws(() => validate(q, v, o), RangeError); };
  bad(q => { q[2] = NaN; }); bad(q => { q[0] = Infinity; }); bad(q => { q[3] = -1; });
  bad(null, { G: NaN, eps: 1 }); bad(null, { G: 1, eps: 0 }); bad(null, { G: 1, eps: -1 }); bad(null, { G: 1, eps: 1, dt: 0 });
  assert.throws(() => validate(p, v.subarray(4), P), RangeError); assert.throws(() => createScenario('x', 512), RangeError); assert.throws(() => createScenario('cluster', 1.5), RangeError);
});
