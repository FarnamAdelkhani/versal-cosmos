// Test the app's VMK180 mode against a software stand-in. No hardware is involved here;
// hardware/board/validate.js tests the real board. SPDX-License-Identifier: Apache-2.0
import { open } from '../scripts/browser.js';
import { attach } from '../scripts/serve.js';
import { CORES } from '../scripts/board.js';
import { directForces, leapfrog, diagnostics } from '../engine/physics/gravity.js';
let failed = 0; const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };
let m, status = 0, steps = 0, loads = 0;
const state = () => { const d = m ? diagnostics(m.pos, m.vel, m.acc) : { kinetic: 0, momentum: [0, 0, 0] }; return { status, tickHz: 1e8, kernelTicks: 1e5, totalTicks: 2e5, kernelCalls: 1, totalSteps: steps,
  audit: { rms: 1e-7, neonTicks: 1e6 }, watchdog: { trips: 0, longestCycles: 6e5 }, telemetry: d, cores: CORES.map(name => ({ name, alive: true })) }; };
attach({
  async state() { return state(); }, async audit() { return state(); },
  async load({ pos, vel, G, eps }) { loads++; m = { pos: Float64Array.from(pos), vel: Float64Array.from(vel), acc: new Float64Array(pos.length), f: (p, a) => directForces(p, a, { G, eps }) }; m.f(m.pos, m.acc); steps = 0; return state(); },
  async step(n, dt) { for (let i = 0; i < n; i++) leapfrog(m.pos, m.vel, m.acc, dt, m.f); steps += n; return state(); },
  async positions() { return Float32Array.from(m.pos); }, async velocities() { return Float32Array.from(m.vel); },
});
const p = await open('/app/?backend=fpga&n=512', { width: 1280, height: 720 });
try {
  await p.until('!!window.cosmos'); check(await p.eval('cosmos.S.backend') === 'fpga', 'the VMK180 option is available when a board is attached');
  await p.until('cosmos.S.steps > 60 && cosmos.S.drift'); const d = await p.eval('cosmos.S.drift.energy'); check(d < 0.02, `the page follows the board (energy drift ${d.toExponential(1)})`);
  check(await p.eval('cosmos.S.steps') <= steps, 'the page never claims more steps than the board took');
  check(await p.eval(`document.querySelectorAll('#cores p').length`) === 5, 'the fabric and four processors are listed');
  const before = loads; await p.eval(`(() => { const e = document.getElementById('G'); e.value = 2; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await p.until('cosmos.board().G === 2 && cosmos.board().next'); check(loads > before, 'changing gravity reloads the board');
  await p.eval(`document.getElementById('audit').click()`); await p.until(`/RMS error/.test(document.getElementById('cores').textContent)`); check(true, 'audit results appear');
  const s0 = await p.eval('cosmos.S.steps'); await p.until(`cosmos.S.steps > ${s0}`); check(true, 'stepping continues after an audit');
  await p.eval(`document.getElementById('step').click()`); await p.until('!cosmos.board().flying && !cosmos.S.single'); const s1 = await p.eval('cosmos.S.steps');
  await p.eval(`document.getElementById('step').click()`); await p.until(`cosmos.S.steps === ${s1 + 1}`); check(true, 'single step advances one step');
  const port = await p.eval('location.port'), r = await fetch(`http://127.0.0.1:${port}/board/state`, { headers: { origin: 'http://example.com' } }); check(r.status === 403, 'requests from other sites are refused');
  const shot = await p.eval(`document.getElementById('message').hidden`); check(shot, 'no error is shown');
  status = 3; await p.eval(`document.getElementById('pause').click()`); await p.until(`/watchdog/.test(document.getElementById('message').textContent)`); check(true, 'a watchdog stop is reported');
  const errors = await p.eval('window.gpuErrors ?? []'); check(!errors.length, `no GPU errors ${errors.slice(0, 1)}`);
} catch (e) { check(false, e.message + ' ' + JSON.stringify(await p.eval(`({ s: cosmos.S.steps, m: document.getElementById('message').textContent })`).catch(() => ''))); } finally { await p.close(); }
console.log(failed ? `FAILED: ${failed}` : 'ALL PASSED'); process.exitCode = failed ? 1 : 0;
