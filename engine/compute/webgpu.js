// Exact all-pairs gravity on the GPU: FP32, kick-drift-kick, every body on every body.
// SPDX-License-Identifier: Apache-2.0
const HEAD = /* wgsl */`
struct Params { n: u32, dt: f32, eps2: f32, G: f32, mcap: f32, rho: f32, pad0: f32, pad1: f32 };
@group(0) @binding(0) var<uniform> P: Params;`;

const FORCE = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read> pos: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> acc: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> rho: array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.n) { return; }
  let p = pos[i];
  var a = vec4f(0);
  var d = 0.0;
  // Two-level summation: block totals keep FP32 rounding from growing with n.
  for (var b = 0u; b < P.n; b += 256u) {
    var s = vec4f(0);
    for (var j = b; j < min(b + 256u, P.n); j++) {
      let q = pos[j];
      let r = q.xyz - p.xyz;
      let inv = inverseSqrt(dot(r, r) + P.eps2);
      let inv2 = inv * inv;
      let mr = q.w * inv;
      s += vec4f(r * (mr * inv2), select(-mr, 0.0, j == i));   // no self term in the potential
      d += min(q.w, P.mcap) * inv * inv2 * inv2;
    }
    a += s;
  }
  acc[i] = a * P.G;
  rho[i] = d * P.rho;                                    // density seen through a Plummer kernel
}`;

const KICK = drift => HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> pos: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> vel: array<vec4f>;
@group(0) @binding(3) var<storage, read> acc: array<vec4f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= P.n) { return; }
  let v = vel[i].xyz + acc[i].xyz * (0.5 * P.dt);
  vel[i] = vec4f(v, 0);
  pos[i] = vec4f(pos[i].xyz ${drift ? '+ v * P.dt' : ''}, pos[i].w);
}`;

export class GpuGravity {
  static async create(device, capacity) {
    const g = new GpuGravity(); g.device = device; g.capacity = capacity; g.n = 0;
    const pipe = async code => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
    [g.force, g.kickDrift, g.kick] = await Promise.all([pipe(FORCE), pipe(KICK(true)), pipe(KICK(false))]);
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
    const buf = (size, usage = S) => device.createBuffer({ size, usage });
    g.params = buf(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    g.pos = buf(16 * capacity); g.vel = buf(16 * capacity); g.acc = buf(16 * capacity); g.rho = buf(4 * capacity);
    const bind = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: list.map(([binding, buffer]) => ({ binding, resource: { buffer } })) });
    g.gForce = bind(g.force, [[0, g.params], [1, g.pos], [3, g.acc], [4, g.rho]]);
    const all = [[0, g.params], [1, g.pos], [2, g.vel], [3, g.acc]];
    g.gKD = bind(g.kickDrift, all);
    g.gK = bind(g.kick, all);
    return g;
  }
  upload(pos, vel, at = 0) {
    this.device.queue.writeBuffer(this.pos, 16 * at, pos); this.device.queue.writeBuffer(this.vel, 16 * at, vel);
    this.n = at + pos.length / 4;
  }
  configure({ G, eps, dt, mcap }) {
    const a = new ArrayBuffer(32); new Uint32Array(a)[0] = this.n;
    new Float32Array(a).set([dt, eps * eps, G, mcap, 3 * eps * eps / (4 * Math.PI)], 1);
    this.device.queue.writeBuffer(this.params, 0, a);
  }
  #run(pass, pipe, group) { pass.setPipeline(pipe); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(this.n / 64)); }
  encodeForces(pass) { this.#run(pass, this.force, this.gForce); }
  encodeSteps(pass, steps) {
    for (let s = 0; s < steps; s++) { this.#run(pass, this.kickDrift, this.gKD); this.encodeForces(pass); this.#run(pass, this.kick, this.gK); }
  }
  // Copy a consistent snapshot of positions, velocities and accelerations back to the host.
  async read() {
    const n = this.n, bytes = 16 * n, out = this.device.createBuffer({ size: 3 * bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const e = this.device.createCommandEncoder();
    [this.pos, this.vel, this.acc].forEach((b, k) => e.copyBufferToBuffer(b, 0, out, k * bytes, bytes));
    this.device.queue.submit([e.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const all = new Float32Array(out.getMappedRange().slice(0)); out.destroy();
    const k = 4 * n;                                     // n may have grown while the copy was in flight
    return { pos: all.subarray(0, k), vel: all.subarray(k, 2 * k), acc: all.subarray(2 * k) };
  }
  destroy() { for (const b of [this.params, this.pos, this.vel, this.acc, this.rho]) b.destroy(); }
}

export async function requestDevice() {
  if (!globalThis.navigator?.gpu) throw new Error('This browser does not expose WebGPU.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter is available.');
  const L = adapter.limits, device = await adapter.requestDevice({
    requiredFeatures: ['timestamp-query'].filter(f => adapter.features.has(f)),
    requiredLimits: { maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxBufferSize: L.maxBufferSize },
  });
  return { device, info: adapter.info };
}
