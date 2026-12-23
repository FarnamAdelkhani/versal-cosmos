// Smoothed orbit camera. SPDX-License-Identifier: Apache-2.0
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export class Camera {
  constructor() { this.fov = 0.72; this.mode = 'cinematic'; this.goal = { yaw: 0, pitch: 0.5, dist: 40, at: [0, 0, 0] }; this.now = structuredClone(this.goal); this.scene = {}; }
  reset(c) { this.scene = c; this.goal = { yaw: c.yaw, pitch: c.pitch, dist: c.dolly ? c.dolly[0][1] : c.dist, at: [0, 0, 0] }; this.now = structuredClone(this.goal); }
  orbit(dx, dy) { this.goal.yaw -= dx * 0.005; this.goal.pitch = clamp(this.goal.pitch + dy * 0.005, -1.55, 1.55); }
  zoom(d) { this.goal.dist = clamp(this.goal.dist * Math.exp(d), 1.5, 400); }
  pan(dx, dy, h) {
    const { right, up } = this.basis(), k = 2 * Math.tan(this.fov / 2) * this.now.dist / h;
    for (let i = 0; i < 3; i++) this.goal.at[i] += (-dx * right[i] + dy * up[i]) * k;
  }
  update(dt, t) {
    if (this.mode === 'cinematic') {
      this.goal.yaw += (this.scene.drift ?? 0.03) * dt;
      const d = this.scene.dolly;
      if (d) {
        let i = 0; while (i < d.length - 2 && t > d[i + 1][0]) i++;
        const u = clamp((t - d[i][0]) / (d[i + 1][0] - d[i][0]), 0, 1), s = u * u * (3 - 2 * u);
        this.goal.dist = d[i][1] + (d[i + 1][1] - d[i][1]) * s;
      }
    }
    const k = 1 - Math.exp(-dt * 7), a = this.now, g = this.goal;
    a.yaw += (g.yaw - a.yaw) * k; a.pitch += (g.pitch - a.pitch) * k; a.dist += (g.dist - a.dist) * k;
    for (let i = 0; i < 3; i++) a.at[i] += (g.at[i] - a.at[i]) * k;
  }
  basis() {
    const { yaw, pitch, dist, at } = this.now, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const back = [sy * cp, sp, cy * cp], right = [cy, 0, -sy], up = [-sy * sp, cp, -cy * sp];
    return { right, up, back, eye: at.map((c, i) => c + back[i] * dist) };
  }
  view() {
    const { right: r, up: u, back: b, eye: e } = this.basis(), d = a => -(a[0] * e[0] + a[1] * e[1] + a[2] * e[2]);
    return [r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0, d(r), d(u), d(b), 1];
  }
  // Point under the cursor on the plane through the target, facing the camera.
  pick(x, y, w, h) {
    const { right, up } = this.basis(), k = Math.tan(this.fov / 2) * this.now.dist, u = (2 * x / w - 1) * k * w / h, v = (1 - 2 * y / h) * k;
    return this.now.at.map((c, i) => c + right[i] * u + up[i] * v);
  }
}
