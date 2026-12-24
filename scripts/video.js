// Record the README tour from the running app: real time, real mouse input, nothing staged but the captions.
// Usage: node scripts/video.js [clip ... | encode]    Needs ffmpeg (on PATH or in FFMPEG). Clips stay in build/video, so one can be
// redone alone. The vmk180 clip needs a board that is loaded, connected and idle. SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open } from './browser.js';
import { attach } from './serve.js';

const FFMPEG = process.env.FFMPEG ?? 'ffmpeg', W = 1280, H = 720, dir = fileURLToPath(new URL('../build/video/', import.meta.url)), root = fileURLToPath(new URL('..', import.meta.url));
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(dir, { recursive: true });

// Each clip: scene, bodies, steps to run before recording, then what happens on camera.
const clips = {
  open: { scene: 'collision', n: 65536, skip: 330, bare: true, async run(t) { await t.title('COSMOS', 'Every star pulls on every other star'); await sleep(3300); await t.say('Galactic Collision', '65,536 bodies, 4.3 billion interactions every step'); await sleep(3700); } },
  horizon: { scene: 'horizon', n: 32768, skip: 900, async run(t) { await t.say('Event Horizon', 'A disk and a star cluster torn apart, with light bending drawn on top'); await sleep(4000); } },
  binary: { scene: 'binary', n: 32768, skip: 1000, async run(t) { await t.say('Binary System', 'Two heavy bodies carve a gap and trade stars'); await sleep(3500); } },
  genesis: { scene: 'genesis', n: 32768, skip: 620, async run(t) { await t.say('Genesis', 'A cold cloud collapses into clumps'); await sleep(4000); } },
  rogue: { scene: 'rogue', n: 32768, skip: 380, async run(t) { await t.say('Rogue Singularity', 'A massive intruder falls through a spiral disk'); await sleep(4000); } },
  cluster: { scene: 'cluster', n: 32768, skip: 300, async run(t) { await t.say('Globular Cluster', 'A star cluster in equilibrium'); await sleep(3000); } },
  color: { scene: 'rogue', n: 32768, skip: 560, async run(t) {
    for (const [v, name, note] of [[1, 'Speed', 'Fast stars stand out'], [2, 'Density', 'Where stars crowd together'], [3, 'Mass', 'Heavy bodies stand out'], [4, 'Origin', 'Which galaxy or group a star came from'], [5, 'Line of sight', 'Blue approaches, red recedes']]) { await t.choose('color', v); await t.say(`Color: ${name}`, note); await sleep(1300); }
  } },
  camera: { scene: 'collision', n: 32768, skip: 640, async run(t) {
    await t.say('Fly around it', 'Drag to orbit, scroll to zoom, right-drag to pan'); await t.move(700, 330, 300);
    await t.drag([700, 330], [430, 250], 1500); await t.scroll(-110, 9); await t.drag([500, 260], [780, 400], 1500); await t.scroll(110, 7); await t.drag([640, 340], [560, 400], 700, 'right'); await sleep(500);
  } },
  controls: { scene: 'collision', n: 32768, skip: 520, async run(t) {
    await t.say('Change gravity while it runs', 'Stronger gravity pulls the galaxies back in'); await t.slide('G', 2.6, 700); await sleep(1700);
    await t.say('Softening', 'How close stars can get before gravity levels off'); await t.slide('eps', 0.9, 600); await sleep(900);
    await t.say('Trails and bloom', 'From bare points to long exposures'); await t.slide('trails', 3, 600); await t.slide('bloom', 1.9, 600); await sleep(900);
    await t.say('Speed', 'From a tenth to four times normal'); await t.slide('speed', 3, 600); await sleep(1300);
  } },
  time: { scene: 'collision', n: 32768, skip: 760, async run(t) {
    await t.say('Pause and step', 'Advance one physics step at a time'); await t.click('#pause'); await sleep(450); for (let i = 0; i < 4; i++) { await t.click('#step', 90); await sleep(230); } await t.click('#pause'); await sleep(500);
    await t.say('Shortcuts for everything', 'Including full screen and saving an image'); await t.click('#help'); await sleep(2200);
  } },
  sandbox: { scene: 'sandbox', n: 16384, skip: 60, async run(t) {
    await t.say('Sandbox', 'Shift-drag to throw something into the disk'); await t.throw('galaxy', [290, 250], [390, 300]); await sleep(1100);
    await t.say('Sandbox', 'Small galaxies, star clouds, attractors and heavy stars'); await t.throw('cloud', [930, 560], [850, 500]); await sleep(700); await t.throw('attractor', [470, 560], [560, 500]); await sleep(3300);
  } },
  physics: { scene: 'collision', n: 32768, skip: 420, async run(t) { await t.mark('#telemetry'); await t.say('Check the physics live', 'Energy and momentum drift, frame rate and compute time, all measured'); await sleep(4000); } },
  compute: { scene: 'collision', n: 32768, skip: 300, async run(t) {
    await t.say('Up to 131,072 bodies on the GPU', '17 billion interactions every step, none approximated'); await t.choose('count', 131072); await sleep(3600);
    await t.say('Or run on the CPU', 'Barnes-Hut approximation, or an exact double-precision reference'); await t.choose('backend', 'tree'); await sleep(2000); await t.choose('backend', 'direct'); await sleep(1700);
  } },
  vmk180: { scene: 'collision', n: 16384, skip: 0, board: true, async run(t) {
    await t.say('Or on an AMD Versal VMK180', '256 gravity pipelines in the FPGA. Four Arm cores integrate, check and supervise', 'top'); await t.mark('#board'); await sleep(4600);
    await t.say('Audit the FPGA', 'A second processor recomputes a sample of forces in double precision', 'top'); await t.click('#audit'); await t.until(`/RMS error/.test(document.getElementById('cores').textContent)`); await sleep(2600);
  } },
  close: { scene: 'collision', n: 65536, skip: 900, bare: true, async run(t) { await t.title('COSMOS', 'github.com/FarnamAdelkhani/versal-cosmos'); await sleep(3600); } },
};

const OVERLAY = `(() => {
  const s = document.createElement('style'); s.textContent = \`
    #cap { position: fixed; left: 50%; bottom: 74px; transform: translateX(-50%); text-align: center; color: #fff; pointer-events: none; z-index: 50; transition: opacity .25s; text-shadow: 0 0 14px #000, 0 0 5px #000; width: 700px }
    #cap b { display: block; font-size: 30px; font-weight: 600; letter-spacing: .01em } #cap span { display: block; font-size: 17px; margin-top: 5px; color: #dfe6f5 }
    #cap.top { bottom: auto; top: 40px; width: 620px }
    #cap.big { bottom: 50%; transform: translate(-50%, 50%); width: 1000px } #cap.big b { font-size: 76px; font-weight: 300; letter-spacing: .32em; margin-right: -.32em } #cap.big span { font-size: 25px; margin-top: 12px }
    #cur { position: fixed; left: 0; top: 0; z-index: 60; pointer-events: none; opacity: 0; transition: opacity .2s } #cur.on { opacity: 1 }
    #cur i { position: absolute; left: -15px; top: -15px; width: 30px; height: 30px; border-radius: 50%; border: 2px solid #ffc27a; opacity: 0 } #cur.down i { opacity: 1 }
    .mark { outline: 2px solid #ffb35c; outline-offset: 8px; border-radius: 4px }\`; document.head.append(s);
  const c = document.createElement('div'); c.id = 'cap'; c.style.opacity = 0; const m = document.createElement('div'); m.id = 'cur';
  m.innerHTML = '<i></i><svg width="22" height="30" viewBox="0 0 22 30"><path d="M1 1v22l5.5-5 4 9.5 4-1.7-4-9.3H18z" fill="#fff" stroke="#000" stroke-width="1.4"/></svg>';
  document.body.append(c, m);
  for (const e of ['pointermove', 'pointerdown', 'pointerup']) addEventListener(e, v => { m.style.transform = 'translate(' + v.clientX + 'px,' + v.clientY + 'px)'; m.classList.add('on'); m.classList.toggle('down', v.buttons > 0); }, true);
  window.say = (a, b, place = '') => { c.style.opacity = 0; setTimeout(() => { c.className = place; c.replaceChildren(Object.assign(document.createElement('b'), { textContent: a }), Object.assign(document.createElement('span'), { textContent: b })); c.style.opacity = 1; }, c.textContent ? 200 : 0); };
})()`;

function stage(p) {                                      // the actor: every action is real browser input
  let at = [W * 0.6, H * 0.5];
  const mouse = (type, [x, y], more = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, ...more });
  const glide = async (to, ms, more) => { const from = at, t0 = performance.now(); for (let u = 0; u < 1;) { u = Math.min(1, (performance.now() - t0) / ms); const e = u * u * (3 - 2 * u); at = from.map((c, i) => c + (to[i] - c) * e); await mouse('mouseMoved', at, more); await sleep(8); } };
  const box = q => p.eval(`(() => { const r = document.querySelector('${q}').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
  const press = async (button, modifiers = 0) => { await mouse('mousePressed', at, { button, buttons: button === 'right' ? 2 : 1, clickCount: 1, modifiers }); };
  const release = async (button, modifiers = 0) => { await mouse('mouseReleased', at, { button, buttons: 0, clickCount: 1, modifiers }); };
  const t = {
    until: q => p.until(q), say: (...a) => p.eval(`say(...${JSON.stringify(a)})`), title: (a, b) => t.say(a, b, 'big'),
    mark: q => p.eval(`document.querySelector('${q}').classList.add('mark')`), move: (x, y, ms) => glide([x, y], ms),
    async click(q, ms = 380) { const [x, y, w, h] = await box(q); await glide([x + w / 2, y + h / 2], ms); await press('left'); await sleep(90); await release('left'); },
    async drag(from, to, ms, button = 'left', modifiers = 0) { await glide(from, 260); await press(button, modifiers); await glide(to, ms, { button, buttons: button === 'right' ? 2 : 1, modifiers }); await release(button, modifiers); },
    async scroll(delta, times) { for (let i = 0; i < times; i++) { await mouse('mouseWheel', at, { deltaX: 0, deltaY: delta }); await sleep(70); } },
    async slide(id, value, ms) {
      const [x, y, w, h] = await box('#' + id), [v, lo, hi, tw] = await p.eval(`(() => { const e = document.getElementById('${id}'); return [+e.value, +e.min, +e.max, 10]; })()`), px = k => x + tw / 2 + (w - tw) * (k - lo) / (hi - lo);
      await t.drag([px(v), y + h / 2], [px(value), y + h / 2], ms);
    },
    async choose(id, value) {                            // native menus open outside the page, so the value is set directly
      const [x, y, w, h] = await box('#' + id); await glide([x + w * 0.7, y + h / 2], 280); await p.eval(`document.getElementById('cur').classList.add('down')`); await sleep(120);
      await p.eval(`(() => { const e = document.getElementById('${id}'); e.value = '${value}'; e.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('cur').classList.remove('down'); })()`);
    },
    async throw(kind, from, to) { await t.choose('object', kind); await t.drag(from, to, 380, 'left', 8); },
  };
  return t;
}

const inbox = {}, sink = createServer((q, r) => { const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => { r.end(); inbox[q.url.slice(1)]?.(Buffer.concat(parts)); }); });
await new Promise(r => sink.listen(0, '127.0.0.1', r));
async function record(name) {
  const c = clips[name]; let board;
  if (c.board) {
    const { Board } = await import('./board.js'); board = await Board.open(); const a = (await board.state()).seq; await sleep(700);
    if ((await board.state()).seq !== a) { await board.close(); throw new Error('the board is in use'); }
    attach(board);
  }
  // The window is larger than the page by Chrome's frame and its "sharing this tab" bar.
  const p = await open(`/app/?scene=${c.scene}&n=${c.n}${c.bare ? '&bare' : ''}${c.board ? '&backend=fpga' : ''}`, { width: W, height: H, args: [`--window-size=${W + 18},${H + 209}`, '--force-device-scale-factor=1.5', '--auto-accept-this-tab-capture'] });
  try {
    await p.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: false });
    await p.until('!!window.cosmos'); await p.eval(OVERLAY);
    await p.eval(`(async () => { window.cap = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, width: 1920, height: 1080 }, preferCurrentTab: true, audio: false }); })()`, true);
    await sleep(900);                                    // let the bar finish sliding in
    if (c.skip) await p.eval(`(async () => { for (let i = cosmos.S.steps; i < ${c.skip}; i += 4) { cosmos.advance(4, 1 / 30); if (i % 32 < 4) await cosmos.device.queue.onSubmittedWorkDone(); } await cosmos.device.queue.onSubmittedWorkDone(); })()`);
    const got = new Promise(r => { inbox[name] = r; });
    await p.eval(`(() => { const parts = []; window.rec = new MediaRecorder(cap, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 40e6 }); rec.ondataavailable = e => parts.push(e.data); rec.onstop = () => fetch('http://127.0.0.1:${sink.address().port}/${name}', { method: 'POST', mode: 'no-cors', body: new Blob(parts) }); rec.start(250); })()`);
    const t0 = performance.now(); await c.run(stage(p)); const s = (performance.now() - t0) / 1000;
    const fps = await p.eval('rec.stop(), cosmos.S.fps'); writeFileSync(`${dir}${name}.webm`, await got);
    const errors = await p.eval(`(window.gpuErrors ?? []).concat(document.getElementById('message').hidden ? [] : [document.getElementById('message').textContent])`);
    console.log(`${name}: ${s.toFixed(1)} s, app at ${fps.toFixed(0)} fps ${errors.join(' ')}`); if (errors.length) process.exitCode = 1;
  } finally { await p.close(); if (board) { attach(undefined); await board.close(); } }
}
const ffmpeg = (...a) => new Promise((ok, no) => spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] }).once('error', no).once('exit', c => c ? no(new Error('ffmpeg failed')) : ok()));

try { for (const name of process.argv[2] === 'encode' ? [] : process.argv.length > 2 ? process.argv.slice(2) : Object.keys(clips)) await record(name); } finally { sink.close(); }
const ready = Object.keys(clips).filter(k => existsSync(`${dir}${k}.webm`));
if (ready.length < Object.keys(clips).length) { console.log(`Recorded ${ready.length} of ${Object.keys(clips).length} clips. The film is made once all exist.`); process.exit(); }
const lossless = ready.map(k => () => ffmpeg('-i', `${k}.webm`, '-vf', 'fps=30,scale=1920:1080,fade=in:0:7,reverse,fade=in:0:7,reverse,format=yuv420p', '-an', '-c:v', 'ffv1', `${k}.mkv`));
await Promise.all([1, 2, 3, 4].map(async () => { while (lossless.length) await lossless.shift()(); }));
writeFileSync(dir + 'list.txt', ready.map(k => `file '${k}.mkv'`).join('\n'));
const BLACK = "lutyuv=y='if(lt(val,26),16+max(0,val-20)*1.6,val)':u='if(lt(abs(val-128),3),128,val)':v='if(lt(abs(val-128),3),128,val)'";   // clean blacks compress without blocks
const film = ['-f', 'concat', '-i', 'list.txt'];
await Promise.all([                                      // GitHub plays an animated image in a README, but not a video file
  ffmpeg(...film, '-c:v', process.env.ENCODER ?? 'libx264', '-b:v', '2600k', '-maxrate', '6M', '-bufsize', '8M', '-movflags', '+faststart', root + 'assets/tour.mp4'),
  ffmpeg(...film, '-vf', `fps=10,scale=800:-2:flags=lanczos,${BLACK},format=yuv420p`, '-c:v', 'libwebp_anim', '-loop', '0', '-quality', '60', '-compression_level', '4', root + 'assets/tour.webp'),
]);
console.log('assets/tour.mp4 and assets/tour.webp');
