// Seeded initial conditions. Every body returned here is an independent gravitating mass.
// attr = [temperature 0..1, luminosity, kind, group]; kind 0 star, 1 star in a gas-rich arm, 2 attractor.
// SPDX-License-Identifier: Apache-2.0
import { rng } from '../physics/random.js';

class Bodies {
  constructor(n) { this.n = 0; this.pos = new Float32Array(4 * n); this.vel = new Float32Array(4 * n); this.attr = new Float32Array(4 * n); }
  add(p, v, m, temp = 0.5, lum = 1, kind = 0, group = 0) {
    const i = 4 * this.n++;
    this.pos.set([p[0], p[1], p[2], m], i); this.vel.set([v[0], v[1], v[2], 0], i); this.attr.set([temp, lum, kind, group], i);
  }
  // Move to the centre-of-mass frame so total momentum starts at zero.
  recentre() {
    const c = [0, 0, 0, 0, 0, 0]; let M = 0;
    for (let i = 0; i < 4 * this.n; i += 4) { const m = this.pos[i + 3]; M += m; for (let k = 0; k < 3; k++) { c[k] += m * this.pos[i + k]; c[3 + k] += m * this.vel[i + k]; } }
    for (let i = 0; i < 4 * this.n; i += 4) for (let k = 0; k < 3; k++) { this.pos[i + k] -= c[k] / M; this.vel[i + k] -= c[3 + k] / M; }
    return this;
  }
}

// Rotate disk coordinates (z = spin axis) by inclination about x, then node about z; world y is up.
function orient(incl, node) {
  const ci = Math.cos(incl), si = Math.sin(incl), cn = Math.cos(node), sn = Math.sin(node);
  return ([x, y, z]) => { const y1 = y * ci - z * si, z1 = y * si + z * ci; return [x * cn - y1 * sn, z1, -(x * sn + y1 * cn)]; };
}
const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const starLum = r => 0.35 + 0.65 * Math.pow(r(), -0.35) * 0.55;

// Central attractor + Plummer bulge + exponential disk seeded along logarithmic arms.
export function galaxy(b, r, o) {
  const { n, M, R, eps, at = [0, 0, 0], v = [0, 0, 0], incl = 0, node = 0, group = 0, arms = 2, core = 0.5, bulge = 0.18, warmth = 0 } = o;
  const T = orient(incl, node), Mc = M * core, Mb = M * bulge, Md = M - Mc - Mb, ab = 0.075 * R, Rd = R / 3;
  const nb = Math.floor(n * 0.2), nd = n - nb - 1;
  const diskNorm = 1 - (1 + 3) * Math.exp(-3);
  const accel = q => {                                  // spherical estimate of inward acceleration
    const x = q / Rd;
    return Mc * q / (q * q + eps * eps) ** 1.5 + Mb * q / (q * q + ab * ab + eps * eps) ** 1.5
      + Md * Math.min(1, (1 - (1 + x) * Math.exp(-x)) / diskNorm) * q / (q * q + eps * eps) ** 1.5;
  };
  b.add(at, v, Mc, 0.3, 1, 2, group);
  for (let i = 0; i < nb; i++) {
    let q; do q = ab / Math.sqrt((r() * 0.985 + 1e-4) ** (-2 / 3) - 1); while (q > 0.6 * R);
    const d = r.dir(), e = r.dir(), s = Math.sqrt(q * accel(q)) * 0.98;
    const k = d[0] * e[0] + d[1] * e[1] + d[2] * e[2], t = e.map((c, j) => c - k * d[j]), l = Math.hypot(...t) || 1;
    b.add(plus(at, T([d[0] * q, d[1] * q, d[2] * q * 0.7])), plus(v, T(t.map(c => c / l * s))), Mb / nb, r.range(0.02, 0.28) + warmth, starLum(r) * 0.8, 0, group);
  }
  for (let i = 0; i < nd; i++) {
    let q; do q = -Rd * Math.log((1 - r()) * (1 - r())); while (q > R || q < 0.055 * R);
    const inArm = r() < 0.68;
    let a = r() * 2 * Math.PI;
    if (inArm) a = 2 * Math.PI * Math.floor(r() * arms) / arms - Math.log(q / (0.1 * R)) / Math.tan(0.3) + r.normal() * (0.16 + 0.12 * (1 - q / R));
    const z = r.normal() * 0.012 * R, s = Math.sqrt(q * accel(q)), sig = 0.045 * s, x = q / R;
    const p = [q * Math.cos(a), q * Math.sin(a), z];
    const u = [-Math.sin(a) * s + r.normal() * sig, Math.cos(a) * s + r.normal() * sig, r.normal() * sig * 0.4];
    const temp = inArm ? r.range(0.62, 1) * (0.55 + 0.45 * Math.min(1, x * 2.4)) : r.range(0.15, 0.6);
    b.add(plus(at, T(p)), plus(v, T(u)), Md / nd, temp + warmth, starLum(r) * (inArm ? 1.25 : 0.6), inArm ? 1 : 0, group);
  }
}

function plummer(b, r, { n, M, a, at = [0, 0, 0], v = [0, 0, 0], group = 0, virial = 1, temp }) {
  for (let i = 0; i < n; i++) {
    let q; do q = a / Math.sqrt((r() * 0.995 + 1e-5) ** (-2 / 3) - 1); while (q > 12 * a);
    let g, y; do { g = r(); y = 0.1 * r(); } while (y > g * g * (1 - g * g) ** 3.5);   // Aarseth sampling
    const s = virial * g * Math.SQRT2 * Math.sqrt(M) * (q * q + a * a) ** -0.25;
    b.add(plus(at, r.dir().map(c => c * q)), plus(v, r.dir().map(c => c * s)), M / n, temp ? temp(r, q) : r.range(0.1, 0.9), starLum(r), 0, group);
  }
}

const SCENES = {
  collision: {
    name: 'Galactic Collision', note: 'Two disk galaxies on a near-parabolic orbit. The first close passage throws out tidal tails.',
    G: 1, eps: 0.28, dt: 0.0025, trail: 10, camera: { yaw: 0.55, pitch: 0.62, dist: 48, drift: 0.035, dolly: [[0, 42], [5, 29], [11, 40], [24, 62]] },
    build(b, r, n, s) {
      const Ma = 1000, Mb = 620, mu = Ma + Mb, q = 7.2, d = 27, f = -Math.acos(2 * q / d - 1), k = Math.sqrt(mu / (2 * q));
      const p = [d * Math.cos(f), 0, -d * Math.sin(f)], v = [-k * Math.sin(f), 0, -k * (1 + Math.cos(f))];
      const wa = -Mb / mu, wb = Ma / mu, na = Math.round(n * 0.6);
      galaxy(b, r, { n: na, M: Ma, R: 10.5, eps: s.eps, at: p.map(c => c * wa), v: v.map(c => c * wa), incl: 0.3, node: 0.5, group: 0 });
      galaxy(b, r, { n: n - na, M: Mb, R: 8, eps: s.eps, at: p.map(c => c * wb), v: v.map(c => c * wb), incl: -0.75, node: -0.5, group: 1 });
    },
  },
  horizon: {
    name: 'Event Horizon', note: 'Newtonian orbits around one attractor, with a star cluster being torn apart. Light bending is a weak-field visual effect, not general relativity.',
    G: 1, eps: 0.25, dt: 0.0012, trail: 30, trailGain: 5, size: 0.62, lens: 0.58, dust: 0, light: 1.5, camera: { yaw: 0.3, pitch: 0.15, dist: 23, drift: 0.03 },
    build(b, r, n) {
      const M = 4000, ns = Math.floor(n * 0.14), nd = n - 1 - ns;
      b.add([0, 0, 0], [0, 0, 0], M, 0, 1, 2);
      for (let i = 0; i < nd; i++) {
        const q = 1.95 + 11.5 * r() ** 1.8, a = r() * 2 * Math.PI, w = Math.sqrt(M / q), h = r.normal() * 0.014 * q, ring = 0.55 + 0.45 * Math.sin(q * 5.1 + Math.sin(q * 1.7) * 2);
        b.add([q * Math.cos(a), h, q * Math.sin(a)], [-Math.sin(a) * w, r.normal() * 0.004 * w, Math.cos(a) * w], 6 / nd, Math.max(0.03, 0.6 - (q - 2) * 0.062) + r.normal() * 0.04, 0.25 + ring * starLum(r) * (4 / (q + 0.6)), 0, 0);
      }
      const f = -2.05, pk = 2 * 5.4, d = pk / (1 + Math.cos(f)), k = Math.sqrt(M / pk);
      plummer(b, r, { n: ns, M: 4, a: 0.55, at: [d * Math.cos(f), d * Math.sin(f) * 0.35, d * Math.sin(f) * 0.94], v: [-k * Math.sin(f), k * (1 + Math.cos(f)) * 0.35, k * (1 + Math.cos(f)) * 0.94], group: 1, temp: q => q.range(0.75, 1) });
    },
  },
  genesis: {
    name: 'Genesis', note: 'A cold, clumpy, slowly rotating cloud collapses under its own gravity.',
    G: 1, eps: 0.3, dt: 0.0025, trail: 6, camera: { yaw: 0.2, pitch: 0.4, dist: 46, drift: 0.04, dolly: [[0, 52], [9, 34], [25, 46]] },
    build(b, r, n) {
      const M = 1400, R = 17, modes = Array.from({ length: 18 }, () => ({ d: r.dir(), k: r.range(0.2, 0.75), p: r() * 6.28 }));
      for (let i = 0; i < n; i++) {
        const q = R * Math.cbrt(r()), p = r.dir().map(c => c * q), u = [0, 0, 0]; let den = 0;
        for (const m of modes) { const h = m.k * (m.d[0] * p[0] + m.d[1] * p[1] + m.d[2] * p[2]) + m.p; den += Math.sin(h); for (let k = 0; k < 3; k++) u[k] += m.d[k] * Math.cos(h) * 0.3 / m.k; }
        const x = plus(p, u);
        b.add(x, [x[2] * 0.17, 0, -x[0] * 0.17], M / n, 0.5 + 0.09 * den, starLum(r), den > 1.5 ? 1 : 0, 0);
      }
    },
  },
  binary: {
    name: 'Binary System', note: 'Two massive bodies stir the disk around them and trade stars between their own small disks.',
    G: 1, eps: 0.25, dt: 0.002, trail: 24, trailGain: 2, camera: { yaw: 0.7, pitch: 0.7, dist: 36, drift: 0.03 },
    build(b, r, n) {
      const Ma = 900, Mb = 600, M = Ma + Mb, a = 9, w = Math.sqrt(M / a ** 3), xa = -a * Mb / M, xb = a * Ma / M;
      const ring = (m, cx, cv, q0, q1, k, mass, t0, t1, g) => {
        for (let i = 0; i < k; i++) {
          const q = g === 2 ? q0 + (q1 - q0) * r() ** 1.6 : Math.sqrt(r.range(q0 * q0, q1 * q1)), t = r() * 2 * Math.PI, s = Math.sqrt(m / q);
          b.add([cx + q * Math.cos(t), r.normal() * 0.01 * q, q * Math.sin(t)], [-Math.sin(t) * s, r.normal() * 0.01 * s, cv + Math.cos(t) * s], mass / k, r.range(t0, t1), starLum(r), g === 2 ? 1 : 0, g === 2 ? 0 : g);
        }
      };
      b.add([xa, 0, 0], [0, 0, xa * w], Ma, 0.2, 1, 2, 0); b.add([xb, 0, 0], [0, 0, xb * w], Mb, 0.9, 1, 2, 1);
      const na = Math.floor(n * 0.2), nb = Math.floor(n * 0.15);
      ring(Ma, xa, xa * w, 0.7, 3.1, na, 3, 0.05, 0.4, 0); ring(Mb, xb, xb * w, 0.7, 2.4, nb, 2, 0.75, 1, 1);
      ring(M, 0, 0, 11.5, 23, n - 2 - na - nb, 12, 0.35, 0.95, 2);
    },
  },
  cluster: {
    name: 'Globular Cluster', note: 'A Plummer sphere sampled in virial equilibrium. It should hold its shape.',
    G: 1, eps: 0.12, dt: 0.0025, trail: 8, size: 0.8, light: 2.2, dust: 0, camera: { yaw: 0, pitch: 0.2, dist: 17, drift: 0.05 },
    build(b, r, n) { plummer(b, r, { n, M: 1000, a: 3.2, temp: u => (u() < 0.16 ? u.range(0, 0.12) : u.range(0.45, 1)) }); },
  },
  rogue: {
    name: 'Rogue Singularity', note: 'A massive intruder falls through a settled spiral disk with a small escort of stars.',
    G: 1, eps: 0.28, dt: 0.0025, trail: 12, camera: { yaw: -0.5, pitch: 0.5, dist: 42, drift: 0.035, dolly: [[0, 42], [7, 32], [20, 52]] },
    build(b, r, n, s) {
      const ni = Math.floor(n * 0.05), at = [15, 13, 8], v = [-10.5, -9.8, -1.6];
      galaxy(b, r, { n: n - 1 - ni, M: 1000, R: 12, eps: s.eps, incl: 0.1, arms: 3 });
      b.add(at, v, 520, 1, 1, 2, 1);
      plummer(b, r, { n: ni, M: 8, a: 0.9, at, v: v.slice(), group: 1, virial: 1, temp: q => q.range(0.85, 1) });
      const f = b.n - ni;                              // put the escort on orbits about the intruder
      for (let i = f; i < b.n; i++) {
        const o = 4 * i, d = [0, 1, 2].map(k => b.pos[o + k] - at[k]), q = Math.hypot(...d) + 0.2, h = Math.hypot(d[0], d[2]) || 1, c = Math.sqrt(520 / q);
        b.vel.set([v[0] - d[2] / h * c, v[1], v[2] + d[0] / h * c], o);
      }
    },
  },
  sandbox: {
    name: 'Sandbox', note: 'Shift-click to place the selected object. Shift-drag to throw it.',
    G: 1, eps: 0.3, dt: 0.0025, trail: 14, camera: { yaw: 0.3, pitch: 0.8, dist: 42, drift: 0 },
    build(b, r, n, s) { galaxy(b, r, { n, M: 700, R: 9, eps: s.eps, incl: 0.05 }); },
  },
};
export const SCENARIOS = Object.entries(SCENES).map(([id, s]) => ({ id, name: s.name, note: s.note }));

export function createScenario(id, n, seed = 20261222) {
  const s = SCENES[id];
  if (!s) throw new RangeError(`unknown scenario ${id}`);
  if (!Number.isInteger(n) || n < 64) throw new RangeError('body count must be an integer of at least 64');
  const b = new Bodies(n);
  s.build(b, rng(seed), n, s);
  if (b.n !== n) throw new Error(`${id} produced ${b.n} of ${n} bodies`);
  b.recentre();
  const { build, ...meta } = s;
  return { id, dust: 1, lens: 0, ...meta, n, pos: b.pos, vel: b.vel, attr: b.attr };
}

export function spawn(kind, at, v, G, eps, seed) {
  const r = rng(seed), k = 1 / Math.sqrt(G || 1);
  const n = { attractor: 1, star: 1, cloud: 1024, galaxy: 2048 }[kind];
  if (!n) throw new RangeError(`unknown object ${kind}`);
  const b = new Bodies(n), g = seed & 1;
  if (kind === 'attractor') b.add(at, v, 400, 0.8, 1, 2, g);
  if (kind === 'star') b.add(at, v, 5, 0.9, 6, 0, g);
  if (kind === 'cloud') plummer(b, r, { n, M: 60, a: 1.3, at, v: v.map(c => c * k), group: g, virial: 0.7, temp: q => q.range(0.6, 1) });
  if (kind === 'galaxy') galaxy(b, r, { n, M: 260, R: 5, eps, at, v: v.map(c => c * k), incl: r.range(-1, 1), node: r.range(0, 6), group: g });
  if (kind === 'cloud' || kind === 'galaxy') for (let i = 0; i < 4 * n; i++) b.vel[i] /= k;
  return b;
}
