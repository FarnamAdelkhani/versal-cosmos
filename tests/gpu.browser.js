// Compare the WebGPU backend with the double-precision reference in a real browser, and exercise the app.
// Usage: node tests/gpu.browser.js   SPDX-License-Identifier: Apache-2.0
import { open } from '../scripts/browser.js';
let failed = 0; const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };
const p = await open('/app/?n=2048', { width: 1280, height: 720 });
try {
  await p.until('!!window.cosmos');
  await p.eval(`(async () => { Object.assign(window, await import('/engine/compute/webgpu.js'), await import('/engine/scenarios/scenarios.js'), await import('/engine/physics/gravity.js')); })()`);
  const forces = await p.eval(`(async () => { const d = cosmos.device, out = [];
    for (const [id, n] of [['collision', 4096], ['horizon', 4096], ['cluster', 2049], ['genesis', 100]]) {
      const s = createScenario(id, n), g = await GpuGravity.create(d, n); g.upload(s.pos, s.vel); g.configure({ ...s, mcap: 1 });
      const e = d.createCommandEncoder(), c = e.beginComputePass(); g.encodeForces(c); c.end(); d.queue.submit([e.finish()]);
      const r = await g.read(), ref = new Float64Array(4 * n); directForces(s.pos, ref, s); let worst = 0, sum = 0, phi = 0;
      for (let i = 0; i < 4 * n; i += 4) { const x = Math.hypot(r.acc[i] - ref[i], r.acc[i+1] - ref[i+1], r.acc[i+2] - ref[i+2]) / Math.hypot(ref[i], ref[i+1], ref[i+2]); worst = Math.max(worst, x || 0); sum += x * x; phi = Math.max(phi, Math.abs(r.acc[i+3] / ref[i+3] - 1)); }
      out.push({ id, n, max: worst, rms: Math.sqrt(sum / n), phi }); g.destroy(); }
    return out; })()`);
  // Worst-case bound for same-sign two-level FP32 summation: (block + blocks) * 2^-24, about 1.6e-5 here.
  const bound = n => (256 + n / 256) * 2 ** -24;
  for (const f of forces) check(f.rms < 2e-6 && f.max < 2e-4 && f.phi < bound(f.n), `GPU vs FP64 ${f.id} n=${f.n}: rms ${f.rms.toExponential(1)}, max ${f.max.toExponential(1)}, potential ${f.phi.toExponential(1)}`);
  const run = `(async () => { const s = createScenario('collision', 2048), g = await GpuGravity.create(cosmos.device, 2048); g.upload(s.pos, s.vel); g.configure({ ...s, mcap: 1 });
    const e = cosmos.device.createCommandEncoder(), c = e.beginComputePass(); g.encodeForces(c); g.encodeSteps(c, 200); c.end(); cosmos.device.queue.submit([e.finish()]); const r = await g.read(); g.destroy();
    return { pos: Array.from(r.pos), bits: new Uint32Array(r.pos.slice().buffer).reduce((h, x) => Math.imul(h ^ x, 16777619) >>> 0, 2166136261) }; })()`;
  const a = await p.eval(run), b = await p.eval(run);
  check(a.bits === b.bits, `200 GPU steps repeat bit for bit on this device (${a.bits.toString(16)})`);
  const { createScenario } = await import('../engine/scenarios/scenarios.js'), G = await import('../engine/physics/gravity.js');
  const s = createScenario('collision', 2048), P = Float64Array.from(s.pos), V = Float64Array.from(s.vel), A = new Float64Array(8192), f = (q, x) => G.directForces(q, x, s); f(P, A);
  for (let i = 0; i < 200; i++) G.leapfrog(P, V, A, s.dt, f);
  const dev = Array.from({ length: 2048 }, (_, i) => Math.hypot(P[4*i] - a.pos[4*i], P[4*i+1] - a.pos[4*i+1], P[4*i+2] - a.pos[4*i+2])).sort((x, y) => x - y)[1024];
  check(dev < 1e-3, `median position difference from FP64 after 200 steps: ${dev.toExponential(1)} length units`);
  for (const id of ['horizon', 'genesis', 'binary', 'cluster', 'rogue', 'sandbox', 'collision']) {
    await p.eval(`cosmos.load('${id}')`); await p.until('cosmos.S.steps > 200 && cosmos.S.drift?.energy > 0');
    const d = await p.eval('({ e: cosmos.S.drift.energy, name: document.getElementById("scene-name").textContent })'); check(d.e < 1e-2, `live scene ${d.name}: energy drift ${d.e.toExponential(1)}`);
  }
  await p.eval(`cosmos.load('sandbox')`); await p.until('cosmos.S.scene.id === "sandbox"');
  for (const k of ['attractor', 'galaxy', 'cloud', 'star']) await p.eval(`document.getElementById('object').value='${k}'; cosmos.place([5,0,0],[6,1,0])`);
  check(await p.eval('cosmos.gpu().n') === 2048 + 1 + 2048 + 1024 + 1, 'sandbox adds simulated bodies');
  await p.until('cosmos.S.drift'); check(await p.eval('!cosmos.S.paused && document.getElementById("message").hidden'), 'placing objects during a readback does not trip the safety stop');
  const key = k => p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, text: k });
  await key(' '); await p.until('cosmos.S.paused', 2000); check(true, 'space pauses');
  const s0 = await p.eval('cosmos.S.steps'); await key('.'); await p.until(`cosmos.S.steps === ${s0 + 1}`); check(true, 'single step advances exactly one step');
  for (const backend of ['tree', 'direct', 'webgpu']) {
    await p.eval(`(() => { const e = document.getElementById('backend'); e.value = '${backend}'; e.dispatchEvent(new Event('input', { bubbles: true })); cosmos.S.paused = false; })()`);
    await p.until(`cosmos.S.backend === '${backend}' && cosmos.S.steps > 5 && cosmos.S.steps < 5000 && cosmos.S.drift`); check(true, `backend ${backend} runs with ${await p.eval('cosmos.gpu().n')} bodies`);
  }
  await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 360, button: 'left', clickCount: 1 });
  await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 380, button: 'left', buttons: 1 }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 700, y: 380, button: 'left' });
  await p.until('cosmos.camera.mode === "free"', 2000); check(true, 'dragging hands the camera to the user');
  const errors = await p.eval('window.gpuErrors ?? []'); check(errors.length === 0 && p.logs.length === 0, `no GPU or console errors ${[...errors, ...p.logs].slice(0, 2).join(' | ')}`);
} catch (e) { check(false, e.message); } finally { await p.close(); }
console.log(failed ? `FAILED: ${failed}` : 'ALL PASSED'); process.exitCode = failed ? 1 : 0;
