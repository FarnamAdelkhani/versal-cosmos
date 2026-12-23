// Zero-dependency server, loopback only. Usage: node scripts/serve.js [port] [--board]
// SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.json': 'application/json' };

// With --board, the page can drive a VMK180 that is already running COSMOS. Requests from other sites are refused.
let board;
export const attach = b => { board = b; };             // tests use a software stand-in
async function api(req, res, url) {
  const host = req.headers.host ?? '', send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || (req.headers.origin && req.headers.origin !== `http://${host}`)) return send(403, '{}');
  if (!board) return url.pathname === '/board/state' ? send(200, 'null') : send(404, '{}');
  try {
    if (board.closed) { const { Board } = await import('./board.js'), { params } = board; board = await Board.open(); board.params = params; }
    const q = k => { const v = Number(url.searchParams.get(k)); if (!Number.isFinite(v)) throw new Error(`bad ${k}`); return v; };
    if (url.pathname === '/board/state' && req.method === 'GET') return send(200, JSON.stringify(await board.state()));
    if (req.method !== 'POST') return send(405, '{}');
    if (url.pathname === '/board/audit') return send(200, JSON.stringify(await board.audit()));
    let s;
    if (url.pathname === '/board/load') {                // body: positions then velocities, FP32
      const parts = []; let size = 0; for await (const c of req) { size += c.length; if (size > 32 * 65536) throw new Error('too many bodies'); parts.push(c); }
      const d = Buffer.concat(parts), f = new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.length)), h = f.length / 2;
      s = await board.load({ pos: f.slice(0, h), vel: f.slice(h), G: q('G'), eps: q('eps') });
    } else if (url.pathname === '/board/step') s = await board.step(Math.max(1, Math.min(1000, q('steps'))), q('dt'));
    else return send(404, '{}');
    if (s.status) { const { STATUS } = await import('./board.js'); return send(409, JSON.stringify({ error: STATUS[s.status] })); }
    // reply: JSON length, JSON padded to 4 bytes, positions, velocities
    const { pos, vel } = s.snapshot ?? { pos: await board.positions(), vel: await board.velocities() }; let j = JSON.stringify(s); j += ' '.repeat((4 - j.length % 4) % 4);
    send(200, Buffer.concat([Buffer.from(Uint32Array.of(j.length).buffer), Buffer.from(j), Buffer.from(pos.buffer), Buffer.from(vel.buffer)]), 'application/octet-stream');
  } catch (e) { send(500, JSON.stringify({ error: e.message })); }
}
export function serve(port = 8180) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname);
      if (path.startsWith('/board/')) return await api(req, res, url);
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
  if (process.argv.includes('--board')) {
    const { Board } = await import('./board.js'); board = await Board.open();
    const c = (await board.state()).cores; if (!c.every(x => x.alive)) { await board.close(); throw new Error('COSMOS is not running on the board. Load it first: hardware/board/board.ps1 load'); }
    console.log(`VMK180 connected over ${board.link}: ${c.map(x => x.name).join(', ')}`);
  }
  const s = await serve(Number(process.argv.slice(2).find(a => +a)) || 8180);
  console.log(`COSMOS is running at http://localhost:${s.address().port}/`);
}
