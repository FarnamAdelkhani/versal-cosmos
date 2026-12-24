// COSMOS application: owns the loop, the backends and the interface. SPDX-License-Identifier: Apache-2.0
import { requestDevice, GpuGravity } from '../engine/compute/webgpu.js';
import { createScenario, spawn, SCENARIOS } from '../engine/scenarios/scenarios.js';
import { directForces, leapfrog, diagnostics } from '../engine/physics/gravity.js';
import { BarnesHut } from '../engine/physics/barneshut.js';
import { Renderer } from '../engine/rendering/renderer.js';
import { Camera } from '../engine/rendering/camera.js';

const $ = id => document.getElementById(id), query = new URLSearchParams(location.search);
const COUNTS = [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072];
const LIMIT = { webgpu: 131072, tree: 16384, direct: 4096, fpga: 65536 };
const LABEL = { webgpu: 'GPU exact FP32', tree: 'CPU Barnes-Hut, theta 0.6', direct: 'CPU exact FP64', fpga: 'VMK180 FPGA, exact FP32' };
const STEP_RATE = 120;                                  // physics steps per second at speed 1
const manual = query.has('manual');

const camera = new Camera(), S = {
  scene: null, n: 16384, backend: 'webgpu', paused: false, speed: 1, steps: 0, wall: 0, owed: 0, scale: 1, seed: 20261222, single: 0,
  base: null, drift: null, stepMs: null, drawMs: null, fps: 0, rate: 0, work: 0,
};
let device, info, gpu, renderer, cpu, tree = new BarnesHut(0.6), stamps, generation = 0, epoch = 0, reading = false, timing = false, board = null;

const fail = text => { $('message').textContent = text; $('message').hidden = false; S.paused = true; };

async function calibrate() {                            // pick a body count this GPU can integrate live
  const time = async (n, passes, rounds) => {           // best round: the first ones include clock ramp-up
    const g = await GpuGravity.create(device, n), s = createScenario('cluster', n); let best = Infinity;
    g.upload(s.pos, s.vel); g.configure({ ...s, mcap: 1 });
    for (let r = 0; r < rounds; r++) {
      const e = device.createCommandEncoder(), p = e.beginComputePass(); for (let i = 0; i < passes; i++) g.encodeForces(p); p.end();
      const t = performance.now(); device.queue.submit([e.finish()]); await device.queue.onSubmittedWorkDone(); best = Math.min(best, (performance.now() - t) / passes);
    }
    g.destroy(); return best;
  };
  const small = await time(4096, 4, 3);                 // small runs cannot fill a large GPU, so confirm at full size
  if (small > 8) return 2048;
  if (small > 3) return 4096;
  const full = await time(32768, 2, 5);
  return full < 7 ? 32768 : full < 28 ? 16384 : 8192;
}

async function load(id = S.scene.id) {
  const mine = ++generation, scene = createScenario(id, S.n, S.seed);
  const old = gpu, next = await GpuGravity.create(device, S.n + (id === 'sandbox' ? 16384 : 0));
  if (mine !== generation) return next.destroy();
  gpu = next; S.scene = scene; S.steps = S.wall = S.owed = 0; S.base = S.drift = null;
  gpu.upload(scene.pos, scene.vel); renderer.setScene(gpu, scene); old?.destroy();
  for (const k of ['G', 'eps']) { $(k).value = scene[k]; }
  camera.reset(scene.camera);
  cpu = null; board = null;
  if (S.backend === 'fpga') { await boardLoad(scene.pos, scene.vel); if (mine !== generation) return; }
  else if (S.backend !== 'webgpu') { cpu = { pos: Float64Array.from(scene.pos), vel: Float64Array.from(scene.vel), acc: new Float64Array(4 * S.n) }; cpuForces(cpu.pos, cpu.acc); }
  retune(); interfaceSync();
}
function retune() {                                     // parameters changed: accelerations and baseline are stale
  const s = S.scene; let mcap = Infinity;
  for (let i = 0; i < 4 * s.n; i += 4) if (s.attr[i + 2] < 1.5) mcap = Math.min(mcap, s.pos[i + 3]);
  gpu.configure({ ...s, mcap: Number.isFinite(mcap) ? mcap * 8 : 1 });
  if (cpu) cpuForces(cpu.pos, cpu.acc);
  if (board?.next && (board.G !== s.G || board.eps !== s.eps || board.n !== gpu.n)) boardLoad();
  const e = device.createCommandEncoder(), p = e.beginComputePass(); gpu.encodeForces(p); p.end(); device.queue.submit([e.finish()]);
  epoch++; S.base = S.drift = null; measure();
}

// VMK180: the board integrates; this page asks for batches of steps and eases between the snapshots that come back.
async function boardCall(path, body) {
  const r = await fetch('/board/' + path, { method: 'POST', body }), d = await r.arrayBuffer();
  if (!r.ok) throw new Error(JSON.parse(new TextDecoder().decode(d)).error ?? `status ${r.status}`);
  if (path === 'audit') return { state: JSON.parse(new TextDecoder().decode(d)) };
  const k = new Uint32Array(d, 0, 1)[0], f = new Float32Array(d, 4 + k), h = f.length / 2;
  return { state: JSON.parse(new TextDecoder().decode(new Uint8Array(d, 4, k))), pos: f.slice(0, h), vel: f.slice(h) };
}
async function boardLoad(pos, vel) {
  const s = S.scene, b = board = { busy: true, n: gpu.n, G: s.G, eps: s.eps, next: null };
  try {
    if (!pos) { const r = await gpu.read(); pos = r.pos; vel = r.vel; if (board !== b) return; b.n = pos.length / 4; }
    const both = new Float32Array(2 * pos.length); both.set(pos); both.set(vel, pos.length);
    const r = await boardCall(`load?G=${s.G}&eps=${s.eps}`, both); if (board !== b) return;
    b.state = r.state; b.next = r; b.film = [r]; b.head = r.state.totalSteps; b.at = performance.now(); cores();
  } catch (e) { if (board === b) fail(`VMK180: ${e.message}`); } finally { b.busy = false; }
}
function boardAsk(now) {
  const b = board; if (!b?.next || b.busy || b.flying > (b.deep ? 1 : 0) || b.auditing || (S.paused && !S.single)) return;
  const late = Math.min((now - (b.asked ?? now)) / 1000, 0.5), most = Math.max(1, Math.floor((b.state.link === 'Ethernet' ? 16 : 250) / (S.stepMs || 5))), rate = STEP_RATE * S.speed; b.asked = now;
  b.owed = Math.min((b.owed ?? 1) + late * rate, Math.max(1, 0.1 * rate));                     // steps due by now; a slow board is not asked to catch up
  const want = S.single || Math.min(most, Math.floor(b.owed)); if (want < 1) return;
  b.owed = Math.max(0, b.owed - want); S.single = 0; boardStep(want);
}
async function boardStep(steps) {
  const b = board; b.flying = (b.flying ?? 0) + 1;
  try {
    const t = performance.now(), r = await boardCall(`step?steps=${steps}&dt=${S.scene.dt}`); if (board !== b) return;
    const now = performance.now(), gap = now - Math.max(t, b.at); S.steps += steps; if (r.state.totalSteps < b.state.totalSteps) return;   // overtaken by a later snapshot
    b.gap = b.gap ? 0.85 * b.gap + 0.15 * gap : gap; b.rate = b.rate ? 0.85 * b.rate + 0.15 * steps / gap : steps / gap;
    b.next = r; b.state = r.state; b.at = now; b.film.push(r);
    S.stepMs = r.state.totalTicks / r.state.kernelCalls / r.state.tickHz * 1e3; b.kernelMs = r.state.kernelTicks / r.state.kernelCalls / r.state.tickHz * 1e3; cores();
  } catch (e) { if (board === b) fail(`VMK180: ${e.message}`); } finally { b.flying--; }
  // Slower than the display: do not wait for the next frame, and let the board compute while it sends.
  b.deep = b.state.link === 'Ethernet' && b.state.image?.pipelines > 0 && b.gap > 12;   // older images keep only one snapshot
  if (board === b && (b.deep || b.gap > 16)) for (let k = b.flying; k < (b.deep ? 2 : 1); k++) if (!S.paused) boardAsk(performance.now());
}
// Plays the snapshots like film: a clock that runs at the average step rate, about one snapshot behind the board,
// so uneven arrivals do not show. Returns true when new positions were uploaded.
function boardShow() {
  const b = board; if (!b?.next || b.next.pos.length !== 4 * gpu.n) return false;
  const now = performance.now(), dt = Math.min(100, now - (b.frame ?? now)), newest = b.next.state.totalSteps, film = b.film; b.frame = now;
  if (b.shown === b.next) return false;
  if (b.rate) { const lag = (newest - b.head) / (b.rate * b.gap); b.head += dt * b.rate * (1 + Math.max(-0.5, Math.min(1, 0.25 * (lag - 1)))); }
  while (film.length > 2 && film[1].state.totalSteps <= b.head) film.shift();
  if (film.length < 2 || b.head >= newest) { b.shown = b.next; b.head = newest; film.splice(0, film.length - 1); gpu.upload(b.next.pos, b.next.vel); return true; }
  const p = film[0].pos, q = film[1].pos, o = b.blend ??= new Float32Array(q.length), s0 = film[0].state.totalSteps, u = Math.max(0, (b.head - s0) / (film[1].state.totalSteps - s0));
  for (let i = 0; i < o.length; i++) o[i] = p[i] + (q[i] - p[i]) * u;
  gpu.upload(o, film[1].vel); return true;
}
function cores() {
  const s = board?.state, sci = x => x.toExponential(1); $('board').hidden = !s; if (!s) return;
  const T = s.telemetry, A = s.audit, rows = [
    ['FPGA fabric', (s.image?.pipelines ? `${s.image.pipelines} pipelines, ` : '') + (board.kernelMs ? `${board.kernelMs.toFixed(3)} ms per pass, ${(gpu.n ** 2 / board.kernelMs / 1e6).toFixed(1)} G pairs/s` : 'ready')],
    ['Cortex-A72 #0', `orbit integration, step ${s.totalSteps.toLocaleString('en')}`],
    ['Cortex-A72 #1', board.auditing ? 'FP64 audit running' : board.audit ? `audit of ${A.targets ? A.targets.toLocaleString('en') : 'all'} bodies, RMS error ${sci(A.rms)}, NEON ${(A.neonTicks / s.tickHz * 1e3).toFixed(0)} ms` : 'FP64 audit on request'],
    ['Cortex-R5F #0', `watchdog, ${s.watchdog.trips} ${s.watchdog.trips === 1 ? 'trip' : 'trips'}, longest run ${(s.watchdog.longestCycles / 6e5).toFixed(2)} ms`],
    ['Cortex-R5F #1', `kinetic ${T.kinetic.toPrecision(4)}, momentum ${sci(Math.hypot(...T.momentum))}`]];
  $('cores').replaceChildren(...rows.map(([k, v]) => { const p = document.createElement('p'), n = document.createElement('b'); n.textContent = k; p.append(n, v); return p; }));
}
function cpuForces(pos, acc) {
  if (S.backend === 'tree') { tree.forces(pos, acc, S.scene); S.work = tree.interactions; }
  else { directForces(pos, acc, S.scene); S.work = (pos.length / 4) ** 2; }
}
async function measure() {
  if (reading) return; reading = true;
  if (S.backend === 'fpga') {                            // energy of the latest board snapshot, evaluated on this GPU
    if (!board?.next || board.next.pos.length !== 4 * gpu.n) { reading = false; return; }
    gpu.upload(board.next.pos, board.next.vel); board.shown = null;
    const e = device.createCommandEncoder(), p = e.beginComputePass(); gpu.encodeForces(p); p.end(); device.queue.submit([e.finish()]);
  }
  const mine = epoch, g = gpu;                           // any reload, spawn or parameter change starts a new epoch
  try {
    const d = cpu ? diagnostics(cpu.pos, cpu.vel, cpu.acc) : await g.read().then(r => diagnostics(r.pos, r.vel, r.acc));
    if (mine !== epoch) return;
    if (!Number.isFinite(d.energy)) return fail('The simulation produced a non-finite value and was stopped. Reset to continue.');
    S.base ??= d;
    const p = Math.hypot(...d.momentum.map((c, i) => c - S.base.momentum[i]));
    S.drift = { energy: Math.abs((d.energy - S.base.energy) / (S.base.energy || 1)), momentum: p / (d.momentumScale || 1) };
  } catch (e) { if (mine === epoch && g === gpu) throw e; } finally { reading = false; if (mine !== epoch) measure(); }
}

function advance(steps, dtCam) {
  const e = device.createCommandEncoder(), stamp = stamps && !timing;
  if (steps && S.backend === 'fpga') {
    if (renderer.settings.color === 2) { const p = e.beginComputePass(); gpu.encodeForces(p); p.end(); }   // density for display only
    renderer.record(e);
  } else if (steps) {
    if (cpu) {
      const t = performance.now();
      for (let i = 0; i < steps; i++) leapfrog(cpu.pos, cpu.vel, cpu.acc, S.scene.dt, cpuForces);
      S.stepMs = (performance.now() - t) / steps;
      gpu.upload(Float32Array.from(cpu.pos), Float32Array.from(cpu.vel));
      if (renderer.settings.color === 2) { const p = e.beginComputePass(); gpu.encodeForces(p); p.end(); }   // density for display only
    } else {
      const p = e.beginComputePass(stamp ? { timestampWrites: { querySet: stamps.set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {});
      gpu.encodeSteps(p, steps); p.end();
    }
    S.steps += steps; renderer.record(e);
  }
  S.wall += steps ? dtCam : 0;
  camera.update(dtCam, S.wall);
  renderer.draw(e, camera, { scale: S.scale, time: S.wall, hole: cpu ? Array.from(cpu.pos.subarray(0, 3)) : S.hole ?? [S.scene.pos[0], S.scene.pos[1], S.scene.pos[2]], stamps: stamp ? stamps.set : null });
  if (stamp) { e.resolveQuerySet(stamps.set, 0, 4, stamps.a, 0); e.copyBufferToBuffer(stamps.a, 0, stamps.b, 0, 32); }
  device.queue.submit([e.finish()]);
  if (stamp) {
    timing = true;
    stamps.b.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(stamps.b.getMappedRange()), ms = (a, b) => Number(t[b] - t[a]) / 1e6;
      if (!cpu && S.backend !== 'fpga' && steps && ms(0, 1) >= 0) S.stepMs = ms(0, 1) / steps;
      if (ms(2, 3) >= 0) S.drawMs = ms(2, 3);
      stamps.b.unmap(); timing = false;
    }).catch(() => { stamps = null; });
  }
}

let last = 0, frames = 0, mark = 0, markSteps = 0, shot = false, lastRead = 0, slow = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (!S.scene) return;
  let steps = 0;
  if (S.backend === 'fpga') {
    boardAsk(now);
    if (S.paused && board) board.asked = undefined;
    steps = boardShow() ? 1 : 0;
  } else if (S.single) { steps = S.single; S.single = 0; } else if (!S.paused) {
    S.owed += dt * STEP_RATE * S.speed;
    const cap = Math.max(1, Math.min(16, Math.floor((cpu ? 24 : 12) / (S.stepMs || 2))));   // keep the display responsive
    steps = Math.min(cap, Math.floor(S.owed)); S.owed = Math.min(1, S.owed - steps);
  }
  advance(steps, dt);
  if (shot) { shot = false; $('view').toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `cosmos-${S.scene.id}-${S.steps}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }); }
  if (S.drawMs > 14) { if (++slow > 40) { S.scale = Math.max(0.5, S.scale - 0.125); slow = 0; } } else if (S.drawMs < 6 && S.scale < 1) { if (--slow < -200) { S.scale = Math.min(1, S.scale + 0.125); slow = 0; } } else slow = 0;
  frames++;
  if (now - mark > 500) {
    S.fps = frames * 1000 / (now - mark); S.rate = Math.max(0, S.steps - markSteps) * 1000 / (now - mark); frames = 0; mark = now; markSteps = S.steps; telemetry();
    if (now - lastRead > 1000 && steps) { lastRead = now; measure(); }
  }
}

const si = x => { for (const [k, u] of [[1e12, ' T'], [1e9, ' G'], [1e6, ' M'], [1e3, ' k']]) if (x >= k) return (x / k).toFixed(1) + u; return x.toFixed(0) + ' '; };
function telemetry() {
  const work = cpu ? S.work : gpu.n ** 2, un = 'unavailable', T = [
    ['Frames', `${S.fps.toFixed(0)}/s`], ['Steps', `${S.rate.toFixed(0)}/s`], ['Bodies', gpu.n.toLocaleString('en')], ['Interactions', `${si(work * S.rate)}/s`],
    ['Physics', S.stepMs == null ? un : `${S.stepMs.toFixed(2)} ms/step`], ['Render', S.drawMs == null ? un : `${S.drawMs.toFixed(2)} ms`],
    ['Time', (S.steps * S.scene.dt).toFixed(2)], ['Energy drift', S.drift ? S.drift.energy.toExponential(1) : 'measuring'], ['Momentum drift', S.drift ? S.drift.momentum.toExponential(1) : 'measuring'],
    ['Compute', LABEL[S.backend]], ['Device', board ? `VMK180 over ${board.state?.link ?? 'JTAG'}` : cpu ? 'this CPU' : [info?.vendor, info?.architecture].filter(Boolean).join(' ') || un], ['FPGA', board?.kernelMs ? `${board.kernelMs.toFixed(3)} ms/pass${board.state.temperature?.now > 0 ? `, ${board.state.temperature.now.toFixed(0)} \u00b0C` : ''}` : un]];
  if (S.backend !== 'fpga') $('board').hidden = true;
  $('telemetry').replaceChildren(...T.map(([k, v]) => { const s = document.createElement('span'), b = document.createElement('b'); s.textContent = k; b.textContent = v; s.append(b); return s; }));
}
function interfaceSync() {
  $('scene-name').textContent = S.scene.name; $('scene-note').textContent = S.scene.note;
  [...$('scenes').children].forEach((b, i) => b.setAttribute('aria-current', SCENARIOS[i].id === S.scene.id));
  $('count').value = S.n; $('backend').value = S.backend; $('camera').value = camera.mode; $('color').value = renderer.settings.color;
  $('pause').textContent = S.paused ? 'Resume' : 'Pause'; $('tools').hidden = S.scene.id !== 'sandbox';
  for (const o of $('count').options) o.disabled = +o.value > LIMIT[S.backend];
  for (const r of document.querySelectorAll('input[type=range]')) r.nextElementSibling.textContent = (+r.value).toFixed(r.step < 0.1 ? 2 : 1);
}
async function place(from, to) {
  const v = to.map((c, i) => (c - from[i]) * 1.5), at = gpu.n, kind = $('object').value;
  const b = spawn(kind, from, v, S.scene.G, S.scene.eps, S.seed + at);
  if (at + b.n > gpu.capacity) return;
  if (cpu) {
    const join = (a, x) => { const o = new Float64Array(a.length + x.length); o.set(a); o.set(x, a.length); return o; };
    cpu.pos = join(cpu.pos, b.pos); cpu.vel = join(cpu.vel, b.vel); cpu.acc = new Float64Array(cpu.pos.length);
  }
  renderer.addBodies(at, b); gpu.upload(b.pos, b.vel, at); retune();
}
function wire() {
  SCENARIOS.forEach((s, i) => { const b = document.createElement('button'), k = document.createElement('span'); k.textContent = i + 1; b.append(k, s.name); b.type = 'button'; b.onclick = () => load(s.id); $('scenes').append(b); });
  COUNTS.forEach(n => $('count').add(new Option(n.toLocaleString('en'), n)));
  const set = renderer.settings, act = {
    pause() { S.paused = !S.paused; $('message').hidden = true; interfaceSync(); }, step() { S.paused = true; S.single = 1; interfaceSync(); }, reset() { $('message').hidden = true; S.paused = false; load(); },
    shot() { shot = true; }, full() { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }, help() { $('keys').open ? $('keys').close() : $('keys').showModal(); },
    camera() { camera.mode = camera.mode === 'free' ? 'cinematic' : 'free'; interfaceSync(); }, color() { set.color = (set.color + 1) % 6; interfaceSync(); }, hide() { document.body.classList.toggle('bare'); },
  };
  for (const k of ['pause', 'step', 'reset', 'shot', 'full', 'help']) $(k).onclick = act[k];
  $('controls').onsubmit = e => e.preventDefault();
  $('controls').oninput = ({ target: t }) => {
    if (t.id === 'speed') S.speed = +t.value;
    if (t.id === 'bloom' || t.id === 'trails' || t.id === 'color') set[t.id] = +t.value;
    if (t.id === 'camera') camera.mode = t.value;
    if (t.id === 'G' || t.id === 'eps') { S.scene[t.id] = +t.value; retune(); }
    if (t.id === 'count') { S.n = +t.value; return load(); }
    if (t.id === 'backend') { S.backend = t.value; S.stepMs = null; S.n = Math.min(S.n, { webgpu: LIMIT.webgpu, tree: 4096, direct: 1024, fpga: 4096 }[t.value]); return load(); }
    interfaceSync();
  };
  const keys = { ' ': 'pause', '.': 'step', r: 'reset', s: 'shot', f: 'full', '?': 'help', c: 'camera', v: 'color', h: 'hide' };
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || /SELECT|INPUT/.test(e.target.tagName) || ($('keys').open && e.key !== '?') || (e.key === ' ' && e.target.tagName === 'BUTTON')) return;
    const k = keys[e.key.toLowerCase()]; if (k) { e.preventDefault(); act[k](); } else if (SCENARIOS[e.key - 1]) load(SCENARIOS[e.key - 1].id);
  });
  $('audit').onclick = async () => {
    const b = board; if (!b || b.auditing) return; b.auditing = true; cores();
    try { while (b.busy || b.flying) await new Promise(r => setTimeout(r, 5)); if (board !== b) return; b.busy = true; b.state = (await boardCall('audit')).state; b.audit = true; b.asked = undefined; }
    catch (e) { fail(`VMK180: ${e.message}`); } finally { b.auditing = b.busy = false; if (board === b) cores(); }
  };
  const c = $('view'); let drag = null;
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 }; if (e.shiftKey && S.scene.id === 'sandbox') drag.from = camera.pick(e.clientX, e.clientY, c.clientWidth, c.clientHeight); };
  c.onpointermove = e => {
    if (!drag || drag.from) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
    if (dx || dy) { if (camera.mode === 'cinematic') { camera.mode = 'free'; interfaceSync(); } drag.pan ? camera.pan(dx, dy, c.clientHeight) : camera.orbit(dx, dy); }
  };
  c.onpointerup = e => { if (drag?.from) place(drag.from, camera.pick(e.clientX, e.clientY, c.clientWidth, c.clientHeight)); drag = null; };
  c.onpointercancel = () => { drag = null; };
  c.oncontextmenu = e => e.preventDefault();
  c.addEventListener('wheel', e => { e.preventDefault(); if (camera.mode === 'cinematic') { camera.mode = 'free'; interfaceSync(); } camera.zoom(e.deltaY * 0.001); }, { passive: false });
}

try {
  ({ device, info } = await requestDevice());
  device.lost.then(i => { if (i.reason !== 'destroyed') fail(`The GPU device was lost (${i.message || 'no detail'}). Reload the page.`); });
  device.addEventListener('uncapturederror', e => { (window.gpuErrors ??= []).push(e.error.message); console.error(e.error.message); });
  renderer = await Renderer.create(device, $('view'));
  if (device.features.has('timestamp-query')) stamps = { set: device.createQuerySet({ type: 'timestamp', count: 4 }), a: device.createBuffer({ size: 32, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), b: device.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }) };
  wire();
  const attached = await fetch('/board/state').then(async r => r.ok && await r.json()).catch(() => null);
  if (attached) { LIMIT.fpga = attached.image?.nmax ?? 16384; const o = $('backend').querySelector('[value=fpga]'); o.disabled = false; o.textContent = 'VMK180 FPGA, exact'; }
  if (LIMIT[query.get('backend')] && !$('backend').querySelector(`[value=${query.get('backend')}]`).disabled) S.backend = query.get('backend');
  const want = +query.get('n'); S.n = COUNTS.includes(want) ? Math.min(want, LIMIT[S.backend]) : S.backend === 'webgpu' ? await calibrate() : 1024;
  if (query.has('color')) renderer.settings.color = +query.get('color') || 0;
  if (query.has('bare')) document.body.classList.add('bare');
  await load(SCENARIOS.some(s => s.id === query.get('scene')) ? query.get('scene') : 'collision');
  window.cosmos = { S, camera, renderer, load, advance, place, measure, gpu: () => gpu, board: () => board, device, telemetry, retune };
  if (!manual) requestAnimationFrame(t => { last = mark = t; loop(t); });
} catch (e) {
  console.error(e);
  fail(`${e.message} COSMOS needs WebGPU: try a current version of Chrome, Edge or Safari with hardware acceleration on.`);
}
