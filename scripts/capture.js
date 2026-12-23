// Render frames from the live simulation. Usage: node scripts/capture.js out.png scene n frames [k=v ...]
// Keys: w h color ui spf(steps per frame) yaw pitch dist bloom  SPDX-License-Identifier: Apache-2.0
import { writeFileSync } from 'node:fs';
import { open } from './browser.js';
const [out, scene, n, frames, ...rest] = process.argv.slice(2), o = { w: 1920, h: 1080, color: 0, spf: 2, ...Object.fromEntries(rest.map(s => s.split('='))) };
const p = await open(`/app/?manual&scene=${scene}&n=${n}&color=${o.color}${o.ui ? '' : '&bare'}`, { width: +o.w, height: +o.h });
try {
  await p.until('!!window.cosmos || !document.getElementById("message").hidden');
  await p.eval(`(async () => { const c = window.cosmos; ${o.bloom ? `c.renderer.settings.bloom=${o.bloom};` : ''}
    for (let i = 0; i < ${frames}; i++) { c.advance(${o.spf}, 1/60); if (i % 8 === 7) await c.device.queue.onSubmittedWorkDone(); }
    ${['yaw', 'pitch', 'dist'].filter(k => o[k]).map(k => `c.camera.goal.${k}=c.camera.now.${k}=${o[k]};`).join('')} c.camera.mode='free'; c.advance(0, 0);
    await c.device.queue.onSubmittedWorkDone(); await c.measure(); c.telemetry(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); })()`);
  writeFileSync(out, out.endsWith('.jpg') ? await p.shot('jpeg', 92) : await p.shot());
  console.log(out, await p.eval('JSON.stringify({drift: cosmos.S.drift, stepMs: cosmos.S.stepMs, drawMs: cosmos.S.drawMs, err: window.gpuErrors?.slice(0,3)})'));
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { if (p.logs.length) console.log(p.logs.slice(0, 6).join('\n')); await p.close(); }
