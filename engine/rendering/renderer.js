// HDR point renderer: additive sprites, world-space trails, bloom chain, filmic composite.
// SPDX-License-Identifier: Apache-2.0
import { STARS, TRAILS, BLOOM, COMPOSITE } from './shaders.js';
const HDR = 'rgba16float', LEVELS = 6, SKY = 2600;
const ADD = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };

export class Renderer {
  static async create(device, canvas) {
    const r = new Renderer(); Object.assign(r, { device, canvas });
    r.format = navigator.gpu.getPreferredCanvasFormat();
    r.ctx = canvas.getContext('webgpu'); r.ctx.configure({ device, format: r.format, alphaMode: 'opaque' });
    const mod = code => device.createShaderModule({ code }), stars = mod(STARS), trails = mod(TRAILS), bloom = mod(BLOOM), comp = mod(COMPOSITE);
    const vis = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    r.sceneLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: vis, buffer: {} },
      ...[1, 2, 3, 4, 5].map(binding => ({ binding, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }))] });
    const scene = device.createPipelineLayout({ bindGroupLayouts: [r.sceneLayout] });
    const make = (m, v, f, { layout = 'auto', format = HDR, blend, depth, topology = 'triangle-list' } = {}) => device.createRenderPipelineAsync({
      layout, vertex: { module: m, entryPoint: v }, fragment: { module: m, entryPoint: f, targets: [{ format, blend }] }, primitive: { topology },
      ...(depth && { depthStencil: { format: 'depth32float', depthCompare: 'greater', depthWriteEnabled: depth === 'write' } }) });
    [r.pBodies, r.pSky, r.pShadow, r.pTrail, r.pDust, r.pDown, r.pUp, r.pComp] = await Promise.all([
      make(stars, 'bodies', 'star', { layout: scene, blend: ADD, depth: 'test' }), make(stars, 'sky', 'star', { layout: scene, blend: ADD, depth: 'test' }),
      make(stars, 'shadow', 'black', { layout: scene, depth: 'write' }), make(trails, 'vs', 'fs', { layout: scene, blend: ADD, depth: 'test', topology: 'line-list' }),
      make(stars, 'dust', 'puff', { layout: scene, blend: ADD }), make(bloom, 'vs', 'down'), make(bloom, 'vs', 'up', { blend: ADD }),
      make(comp, 'vs', 'fs', { format: r.format })]);
    r.frame = device.createBuffer({ size: 160, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    r.linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    r.settings = { bloom: 0.8, trails: 1, color: 0, exposure: 1 };
    return r;
  }

  setScene(gpu, scene) {
    this.hist?.destroy(); this.attr?.destroy();
    const { device } = this, cap = gpu.capacity;
    this.gpu = gpu; this.scene = scene;
    this.slots = Math.max(4, Math.min(48, Math.floor(device.limits.maxStorageBufferBindingSize / (16 * cap))));
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    this.hist = device.createBuffer({ size: 16 * cap * this.slots, usage: S });
    this.attr = device.createBuffer({ size: 16 * cap, usage: S });
    device.queue.writeBuffer(this.attr, 0, scene.attr);
    this.head = 0; this.valid = 0;
    this.group = device.createBindGroup({ layout: this.sceneLayout, entries: [this.frame, gpu.pos, gpu.vel, gpu.rho, this.attr, this.hist].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    let v2 = 0, m = 0, x2 = 0;
    for (let i = 0; i < 4 * scene.n; i += 4) { if (scene.attr[i + 2] > 1.5) continue; m += scene.pos[i + 3]; v2 += scene.vel[i] ** 2 + scene.vel[i + 1] ** 2 + scene.vel[i + 2] ** 2; x2 += scene.pos[i] ** 2 + scene.pos[i + 1] ** 2 + scene.pos[i + 2] ** 2; }
    this.vref = Math.max(1, Math.sqrt(v2 / scene.n)) * (scene.id === 'genesis' ? 6 : 1);
    this.rref = Math.log10(Math.max(1e-9, m / Math.pow(x2 / scene.n, 1.5))) + 0.6;
  }
  addBodies(at, b) {
    const q = this.device.queue; q.writeBuffer(this.attr, 16 * at, b.attr);
    for (let s = 0; s < this.slots; s++) q.writeBuffer(this.hist, 16 * (s * this.gpu.capacity + at), b.pos);
  }
  // Append current positions to the trail ring. Call once per recorded frame.
  record(enc) {
    this.head = (this.head + 1) % this.slots; this.valid = Math.min(this.slots, this.valid + 1);
    enc.copyBufferToBuffer(this.gpu.pos, 0, this.hist, 16 * this.gpu.capacity * this.head, 16 * this.gpu.n);
  }

  #resize(scale) {
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2), W = Math.max(8, Math.round(c.clientWidth * dpr)), H = Math.max(8, Math.round(c.clientHeight * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const w = Math.max(8, Math.round(W * scale)), h = Math.max(8, Math.round(H * scale));
    if (this.w === w && this.h === h) return;
    Object.assign(this, { w, h }); this.tex?.forEach(t => t.destroy());
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, tex = (a, b, format = HDR, mipLevelCount = 1) => this.device.createTexture({ size: [Math.max(1, a), Math.max(1, b)], format, usage, mipLevelCount });
    const levels = Math.max(1, Math.min(LEVELS, Math.floor(Math.log2(Math.min(w, h))) - 1));
    const hdr = tex(w, h), depth = tex(w, h, 'depth32float'), gas = tex(w >> 2, h >> 2), bloom = tex(w >> 1, h >> 1, HDR, levels);
    this.tex = [hdr, depth, gas, bloom]; [this.vHdr, this.vDepth, this.vGas] = [hdr, depth, gas].map(t => t.createView());
    this.mips = Array.from({ length: levels }, (_, i) => bloom.createView({ baseMipLevel: i, mipLevelCount: 1 }));
    const bg = (p, view) => this.device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }, { binding: 1, resource: this.linear }] });
    this.gDown = this.mips.map((_, i) => bg(this.pDown, i ? this.mips[i - 1] : this.vHdr));
    this.gUp = this.mips.map(v => bg(this.pUp, v));
    this.gComp = this.device.createBindGroup({ layout: this.pComp.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.frame } }, { binding: 1, resource: this.vHdr }, { binding: 2, resource: this.mips[0] }, { binding: 3, resource: this.vGas }, { binding: 4, resource: this.linear }] });
  }

  draw(enc, camera, { scale = 1, time = 0, hole = [0, 0, 0], stamps } = {}) {
    this.#resize(scale);
    const s = this.settings, { n, capacity } = this.gpu, f = 1 / Math.tan(camera.fov / 2), sc = this.scene;
    const len = Math.min(Math.round(sc.trail * s.trails), this.slots, this.valid), lum = (sc.light ?? 1) * 0.6 * Math.pow(16384 / n, 0.72);
    const size = (sc.size ?? 1) * 0.075 * Math.pow(16384 / n, 0.16);
    this.device.queue.writeBuffer(this.frame, 0, new Float32Array([...camera.view(), f * this.h / this.w, f, 0.05, this.h, this.w, s.exposure, time, s.color,
      lum, size, this.vref, this.rref, this.head, Math.max(1, len), this.slots, 0.05 * (sc.trailGain ?? 1), ...hole, sc.lens, s.bloom * 0.07, sc.dust, 0.35, capacity]));
    const pass = (view, load, extra) => enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 0] }], ...extra });
    let p = pass(this.vHdr, 'clear', { depthStencilAttachment: { view: this.vDepth, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 0 }, ...(stamps && { timestampWrites: { querySet: stamps, beginningOfPassWriteIndex: 2 } }) });
    p.setBindGroup(0, this.group);
    if (sc.lens > 0) { p.setPipeline(this.pShadow); p.draw(6); }
    p.setPipeline(this.pSky); p.draw(6, SKY);
    if (len > 1) { p.setPipeline(this.pTrail); p.draw(2 * len, n); }
    p.setPipeline(this.pBodies); p.draw(6, n);
    if (sc.lens > 0) p.draw(6, n, 0, capacity);
    p.end();
    p = pass(this.vGas, 'clear'); if (sc.dust > 0) { p.setBindGroup(0, this.group); p.setPipeline(this.pDust); p.draw(6, Math.ceil(n / 3)); } p.end();
    const post = (pipe, group, view, load) => { p = pass(view, load); p.setPipeline(pipe); p.setBindGroup(0, group); p.draw(3); p.end(); };
    this.mips.forEach((v, i) => post(this.pDown, this.gDown[i], v, 'clear'));
    for (let i = this.mips.length - 1; i > 0; i--) post(this.pUp, this.gUp[i], this.mips[i - 1], 'load');
    p = pass(this.ctx.getCurrentTexture().createView(), 'clear', stamps && { timestampWrites: { querySet: stamps, endOfPassWriteIndex: 3 } });
    p.setPipeline(this.pComp); p.setBindGroup(0, this.gComp); p.draw(3); p.end();
  }
}
