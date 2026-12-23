// Regenerate every README image from the live simulation. SPDX-License-Identifier: Apache-2.0
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), only = process.argv.slice(2);
mkdirSync(root + 'assets/screenshots', { recursive: true });
const shots = {
  hero: 'collision 65536 330 w=2400 h=1000 dist=25', collision: 'collision 65536 430', horizon: 'horizon 65536 620 pitch=0.13 dist=19', genesis: 'genesis 65536 560',
  binary: 'binary 65536 700', cluster: 'cluster 65536 200', rogue: 'rogue 65536 420', interface: 'collision 32768 330 ui=1', doppler: 'rogue 65536 300 color=5', density: 'collision 65536 520 color=2',
};
for (const [name, args] of Object.entries(shots)) {
  if (only.length && !only.includes(name)) continue;
  const r = spawnSync(process.execPath, ['scripts/capture.js', `assets/screenshots/${name}.jpg`, ...args.split(' ')], { cwd: root, stdio: 'inherit' });
  if (r.status) process.exitCode = 1;
}
