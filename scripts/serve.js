// Zero-dependency static server, loopback only. Usage: node scripts/serve.js [port]
// SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.json': 'application/json' };
export function serve(port = 8180) {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/') { res.writeHead(302, { location: '/app/' }); return res.end(); }
      let file = resolve(root, '.' + path);
      if (file !== root && !file.startsWith(root + sep)) throw 0;
      if (path.split('/').some(p => p.startsWith('.') && p.length > 1)) throw 0;
      if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'text/plain', 'cache-control': 'no-store' }); res.end(body);
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', () => ok(server)));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await serve(Number(process.argv[2]) || 8180);
  console.log(`COSMOS is running at http://localhost:${s.address().port}/`);
}
