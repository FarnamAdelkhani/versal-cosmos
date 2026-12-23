// Barnes-Hut octree gravity (monopole cells). Approximate: error is set by theta.
// SPDX-License-Identifier: Apache-2.0
const MAX_DEPTH = 40;

export class BarnesHut {
  constructor(theta = 0.6) { this.theta = theta; this.cap = 0; this.interactions = 0; }

  #grow(cap) {
    const copy = (T, old, k) => { const a = new T(cap * k); if (old) a.set(old); return a; };
    this.child = copy(Int32Array, this.child, 8);     // 0 empty, >0 cell, <0 body ~index
    this.cell = copy(Float64Array, this.cell, 4);     // centre of mass, mass
    this.half = copy(Float64Array, this.half, 1);
    this.off = copy(Float64Array, this.off, 1);       // centre-of-mass offset from cell centre
    this.cap = cap;
  }

  build(pos) {
    const n = pos.length / 4;
    if (!this.next || this.next.length < n) this.next = new Int32Array(n);
    if (this.cap < 2 * n + 64) this.#grow(2 * n + 64);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pos.length; i++) if ((i & 3) !== 3) { if (pos[i] < lo) lo = pos[i]; if (pos[i] > hi) hi = pos[i]; }
    const mid = (lo + hi) / 2, H = (hi - lo) / 2 * 1.0001 + 1e-9;
    this.child.fill(0, 0, 8); this.half[0] = H; this.count = 1; this.next.fill(-1);
    for (let i = 0; i < n; i++) {
      const x = pos[4 * i], y = pos[4 * i + 1], z = pos[4 * i + 2];
      let c = 0, h = H, cx = mid, cy = mid, cz = mid, depth = 0;
      for (;;) {
        const o = (x > cx ? 1 : 0) | (y > cy ? 2 : 0) | (z > cz ? 4 : 0), slot = 8 * c + o, v = this.child[slot];
        h /= 2; cx += o & 1 ? h : -h; cy += o & 2 ? h : -h; cz += o & 4 ? h : -h;
        if (v === 0) { this.child[slot] = ~i; break; }
        if (v > 0) { c = v; depth++; continue; }
        if (++depth > MAX_DEPTH) { this.next[i] = ~v; this.child[slot] = ~i; break; } // coincident: chain
        if (this.count === this.cap) this.#grow(this.cap * 2);
        const k = this.count++, b = ~v;
        this.child.fill(0, 8 * k, 8 * k + 8); this.half[k] = h; this.child[slot] = k;
        const q = (pos[4 * b] > cx ? 1 : 0) | (pos[4 * b + 1] > cy ? 2 : 0) | (pos[4 * b + 2] > cz ? 4 : 0);
        this.child[8 * k + q] = v; c = k;
      }
    }
    this.#moments(0, mid, mid, mid, pos);
  }

  #moments(c, cx, cy, cz, pos) {
    let M = 0, X = 0, Y = 0, Z = 0; const h = this.half[c] / 2;
    for (let o = 0; o < 8; o++) {
      const v = this.child[8 * c + o];
      if (v > 0) {
        this.#moments(v, cx + (o & 1 ? h : -h), cy + (o & 2 ? h : -h), cz + (o & 4 ? h : -h), pos);
        const m = this.cell[4 * v + 3]; M += m; X += m * this.cell[4 * v]; Y += m * this.cell[4 * v + 1]; Z += m * this.cell[4 * v + 2];
      } else if (v < 0) for (let b = ~v; b >= 0; b = this.next[b]) {
        const m = pos[4 * b + 3]; M += m; X += m * pos[4 * b]; Y += m * pos[4 * b + 1]; Z += m * pos[4 * b + 2];
      }
    }
    const k = 4 * c;
    if (M > 0) { this.cell[k] = X / M; this.cell[k + 1] = Y / M; this.cell[k + 2] = Z / M; } else { this.cell[k] = cx; this.cell[k + 1] = cy; this.cell[k + 2] = cz; }
    this.cell[k + 3] = M;
    this.off[c] = Math.hypot(this.cell[k] - cx, this.cell[k + 1] - cy, this.cell[k + 2] - cz);
  }

  forces(pos, acc, { G, eps }) {
    this.build(pos);
    const e2 = eps * eps, stack = new Int32Array(8 * (MAX_DEPTH + 2)), { child, cell, half, off, next, theta } = this;
    let work = 0;
    for (let i = 0; i < pos.length; i += 4) {
      const xi = pos[i], yi = pos[i + 1], zi = pos[i + 2], self = i >> 2;
      let ax = 0, ay = 0, az = 0, phi = 0, sp = 1; stack[0] = 0;
      const add = (dx, dy, dz, m) => {
        const inv2 = 1 / (dx * dx + dy * dy + dz * dz + e2), mr = m * Math.sqrt(inv2), s = mr * inv2;
        ax += dx * s; ay += dy * s; az += dz * s; phi -= mr; work++;
      };
      while (sp) {
        const c = stack[--sp], k = 4 * c, dx = cell[k] - xi, dy = cell[k + 1] - yi, dz = cell[k + 2] - zi;
        // Offset-corrected opening criterion (Barnes 1994) keeps lopsided cells safe.
        const reach = 2 * half[c] / theta + off[c];
        if (dx * dx + dy * dy + dz * dz > reach * reach) { add(dx, dy, dz, cell[k + 3]); continue; }
        for (let o = 8 * c; o < 8 * c + 8; o++) {
          const v = child[o];
          if (v > 0) stack[sp++] = v;
          else if (v < 0) for (let b = ~v; b >= 0; b = next[b]) if (b !== self) add(pos[4 * b] - xi, pos[4 * b + 1] - yi, pos[4 * b + 2] - zi, pos[4 * b + 3]);
        }
      }
      acc[i] = G * ax; acc[i + 1] = G * ay; acc[i + 2] = G * az; acc[i + 3] = G * phi;
    }
    this.interactions = work;
  }
}
