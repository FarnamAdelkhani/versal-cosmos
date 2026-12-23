// Double-precision reference physics. This is the ground truth for every other backend.
// Bodies are flat arrays: pos = [x,y,z,m]*n, vel = [x,y,z,_]*n, acc = [ax,ay,az,phi]*n.
// SPDX-License-Identifier: Apache-2.0

export function validate(pos, vel, { G, eps, dt }) {
  if (pos.length === 0 || pos.length % 4 || pos.length !== vel.length) throw new RangeError('body arrays must be non-empty, equal and 4-wide');
  if (!Number.isFinite(G)) throw new RangeError('G must be finite');
  if (!(eps > 0) || !Number.isFinite(eps)) throw new RangeError('softening must be finite and positive');
  if (dt !== undefined && (!Number.isFinite(dt) || dt === 0)) throw new RangeError('timestep must be finite and non-zero');
  for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i]) || !Number.isFinite(vel[i])) throw new RangeError(`non-finite value in body ${i >> 2}`);
  for (let i = 3; i < pos.length; i += 4) if (pos[i] < 0) throw new RangeError(`negative mass in body ${i >> 2}`);
}

// Exact all-pairs acceleration and potential, O(n^2).
export function directForces(pos, acc, { G, eps }) {
  const n = pos.length, e2 = eps * eps;
  for (let i = 0; i < n; i += 4) {
    const xi = pos[i], yi = pos[i + 1], zi = pos[i + 2];
    let ax = 0, ay = 0, az = 0, phi = 0;
    for (let j = 0; j < n; j += 4) {
      if (j === i) continue;
      const dx = pos[j] - xi, dy = pos[j + 1] - yi, dz = pos[j + 2] - zi;
      const inv2 = 1 / (dx * dx + dy * dy + dz * dz + e2);
      const mr = pos[j + 3] * Math.sqrt(inv2), s = mr * inv2;
      ax += dx * s; ay += dy * s; az += dz * s; phi -= mr;
    }
    acc[i] = G * ax; acc[i + 1] = G * ay; acc[i + 2] = G * az; acc[i + 3] = G * phi;
  }
}

// Kick-drift-kick leapfrog. `forces` must leave acc consistent with pos.
export function leapfrog(pos, vel, acc, dt, forces) {
  const h = dt / 2, n = pos.length;
  for (let i = 0; i < n; i += 4) for (let k = i; k < i + 3; k++) { vel[k] += acc[k] * h; pos[k] += vel[k] * dt; }
  forces(pos, acc);
  for (let i = 0; i < n; i += 4) for (let k = i; k < i + 3; k++) vel[k] += acc[k] * h;
}

// Conserved quantities. acc[.,3] must hold the potential from the same positions.
export function diagnostics(pos, vel, acc) {
  let M = 0, ke = 0, pe = 0, pScale = 0;
  const p = [0, 0, 0], L = [0, 0, 0], com = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 4) {
    const m = pos[i + 3], x = pos[i], y = pos[i + 1], z = pos[i + 2], u = vel[i], v = vel[i + 1], w = vel[i + 2];
    const v2 = u * u + v * v + w * w;
    M += m; ke += 0.5 * m * v2; pe += 0.5 * m * acc[i + 3]; pScale += m * Math.sqrt(v2);
    p[0] += m * u; p[1] += m * v; p[2] += m * w;
    com[0] += m * x; com[1] += m * y; com[2] += m * z;
    L[0] += m * (y * w - z * v); L[1] += m * (z * u - x * w); L[2] += m * (x * v - y * u);
  }
  if (M > 0) for (let k = 0; k < 3; k++) com[k] /= M;
  return { mass: M, kinetic: ke, potential: pe, energy: ke + pe, momentum: p, momentumScale: pScale, angular: L, com };
}
