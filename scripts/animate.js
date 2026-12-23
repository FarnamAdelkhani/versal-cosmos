// Record frames for the README animation, then encode with: python scripts/encode_gif.py
// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { open } from './browser.js';
const dir = new URL('../build/frames/', import.meta.url), FRAMES = 96;
rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
const p = await open('/app/?manual&scene=collision&n=32768&bare', { width: 1280, height: 640 });
try {
  await p.until('!!window.cosmos');
  for (let i = 0; i < FRAMES; i++) {
    await p.eval('(async () => { for (let k = 0; k < 5; k++) cosmos.advance(2, 1 / 60); await cosmos.device.queue.onSubmittedWorkDone(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); })()');
    writeFileSync(new URL(String(i).padStart(3, '0') + '.png', dir), await p.shot());
  }
  console.log(`${FRAMES} frames, 10 physics steps apart`);
} finally { await p.close(); }
