<p align="center"><img src="assets/logo.svg" alt="COSMOS" width="560"></p>

<p align="center"><b>Colliding galaxies in your browser, with every star pulling on every other star.<br>And a gravity accelerator for the AMD Versal VMK180.</b></p>

<p align="center"><a href="https://farnamadelkhani.github.io/versal-cosmos/"><b>▶ Try it live in your browser</b></a></p>

<p align="center">
<a href="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml"><img src="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0 license"></a>
</p>

![Two spiral galaxies in a close encounter, pulling out long tidal tails](assets/screenshots/hero.jpg)

COSMOS is a real-time gravitational N-body simulator. On a desktop RTX 4080 SUPER it runs 32,768 bodies at 60 frames and 120 physics steps per second, computing all 1.07 billion pairs at every step. The tidal tails above are not animated or scripted. They come out of the gravity.

It also runs on real hardware. On an AMD VMK180, a 64-pipeline gravity kernel in the FPGA fabric computes the forces while all four Arm cores integrate, audit and supervise, and the same app shows the result. The board is optional.

## See everything it does

![A 94-second tour of COSMOS: seven scenarios, color modes, camera, live controls, sandbox, compute options and the VMK180](assets/tour.webp)

The 94-second tour covers the scenarios, color modes, camera, live controls, sandbox, physics readouts, GPU and CPU modes, and the VMK180. It is recorded live from the running app with `npm run video`, with a real board in the last part. [Watch it in full quality](https://farnamadelkhani.github.io/versal-cosmos/assets/tour.mp4) (1080p, 30 MB).

## Run it

The quickest way is the [live version](https://farnamadelkhani.github.io/versal-cosmos/). It runs on your own GPU, with nothing to install. Everything works there except the VMK180, which needs the local server.

To run it yourself:

You need [Node.js](https://nodejs.org) 22 or later and a browser with WebGPU, such as current Chrome or Edge. There is nothing to install or build.

```sh
git clone https://github.com/FarnamAdelkhani/versal-cosmos.git
cd versal-cosmos
npm start
```

Open http://localhost:8180. The app picks a body count to suit your GPU. Drag to orbit, scroll to zoom, press `1` to `7` for scenarios and `H` to hide the interface.

## Scenarios

| | |
|---|---|
| ![](assets/screenshots/horizon.jpg)<br>**Event Horizon.** An orbiting disk and a star cluster being torn apart. Light bending is a visual effect over Newtonian motion. | ![](assets/screenshots/rogue.jpg)<br>**Rogue Singularity.** A massive intruder falls through a spiral disk. |
| ![](assets/screenshots/binary.jpg)<br>**Binary System.** Two heavy bodies carve a gap and trade stars. | ![](assets/screenshots/genesis.jpg)<br>**Genesis.** A cold cloud collapses into clumps. |
| ![](assets/screenshots/cluster.jpg)<br>**Globular Cluster.** A star cluster in equilibrium. | ![](assets/screenshots/doppler.jpg)<br>**Color modes.** Here, blue stars approach and red stars recede. Speed, density, mass and origin are also available. |

**Galactic Collision** is the default. **Sandbox** lets you throw attractors, star clouds and small galaxies into a disk. All images here are captured from the running app with `npm run gallery`.

![The interface, with controls and live telemetry](assets/screenshots/interface.jpg)

## Is the physics real?

Yes, within Newtonian gravity. Each body feels the softened pull of all the others:

$$\mathbf a_i = G \sum_{j \ne i} \frac{m_j(\mathbf r_j - \mathbf r_i)}{\left(|\mathbf r_j - \mathbf r_i|^2 + \varepsilon^2\right)^{3/2}}$$

The app shows live energy and momentum drift so you can judge a run yourself. In the collision scene, energy drift is about 5e-5 through the first encounter. The GPU is tested against a double-precision reference, and an approximate Barnes-Hut mode is available and labelled as such.

There is no gas, dark matter or relativity, and each body stands for many stars. The faint background stars are decoration. [More on the physics, tests and tolerances](docs/physics.md).

## On the VMK180

![The app driven by a VMK180, listing what the fabric and each processor are doing](assets/screenshots/board.jpg)

Every star above was moved by the board. The fabric computes gravity, one Cortex-A72 integrates the orbits, the other checks the forces in double precision, one Cortex-R5F runs a watchdog, and the other tracks energy and momentum.

Time for one full force calculation, measured on the board at 250 MHz:

| Bodies | 16 pipelines | 64 pipelines | Interactions, 64 pipelines | One A72 core, NEON FP32 |
|---:|---:|---:|---:|---:|
| 1,024 | 0.320 ms | 0.125 ms | 8.4 G/s | 12.0 ms |
| 2,048 | 1.163 ms | 0.380 ms | 11.1 G/s | |
| 4,096 | 4.422 ms | 1.282 ms | 13.1 G/s | 192.0 ms |
| 8,192 | 17.23 ms | 4.662 ms | 14.4 G/s | 766.8 ms |
| 16,384 | 68.02 ms | 17.71 ms | 15.2 G/s | |

At 8,192 bodies, 64 pipelines are about 164 times faster than one A72 core running a NEON loop. A desktop RTX 4080 SUPER is about 5 times faster than the fabric at that size. All 32 [on-board checks](hardware/board/validate.js) pass with 16 pipelines. With 64, 30 pass: the two misses are cycle-model predictions, 5.5% and 2.8% low at 512 and 1,024 bodies.

Over a direct Ethernet cable, one step at 16,384 bodies and its full snapshot take 23 ms, 18 ms of which is the board computing. The app shows about 37 board steps a second at that size and keeps its full 120 a second up to 4,096 bodies. Without the cable it falls back to JTAG, where that size updates less than twice a second.

[Build it and run it on your board](docs/board.md).

## The FPGA kernel

The kernel runs many pipelines side by side, 4 to 64 in the builds below, each finishing one body-to-body interaction per clock. Three ideas make it work:

- **Eight interleaved targets per pipeline** hide the latency of floating-point addition, so no clock is wasted.
- **A table for $x^{-3/2}$** replaces the square root and divider, saving about 45% of the LUTs at 16 pipelines in synthesis estimates, with no loss of accuracy.
- **An on-chip body cache** means each body is read once per call. Compute is the limit, not memory.

| Pipelines | DSP58 | LUT | FF | BRAM18 | UltraRAM | Estimated clock |
|---:|---:|---:|---:|---:|---:|---:|
| 4 | 60 (3%) | 9,777 (1%) | 19,653 | 24 (1%) | 8 (2%) | 322 MHz |
| 8 | 120 (6%) | 13,494 (1%) | 33,806 | 36 (2%) | 8 (2%) | 322 MHz |
| 16 | 240 (12%) | 22,163 (2%) | 66,310 | 60 (3%) | 8 (2%) | 322 MHz |
| 32 | 480 (24%) | 38,011 (4%) | 128,536 | 108 (6%) | 8 (2%) | 322 MHz |
| 64 | 960 (49%) | 66,783 (7%) | 245,856 | 204 (11%) | 8 (2%) | 322 MHz |

*HLS synthesis estimates for a 250 MHz target, with the share of the XCVM1802 in brackets.*

| Pipelines | Target | Setup slack | Hold slack | DSP58 | LUT | FF | BRAM18 | UltraRAM |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 250 MHz, met | 0.399 ns | 0.003 ns | 240 | 9,610 | 34,133 | 60 | 8 |
| 64 | 250 MHz, met | 0.318 ns | 0.011 ns | 960 | 31,150 | 130,005 | 204 | 8 |

*Vivado results after routing, for the kernel alone (out of context). Both complete board designs also meet 250 MHz: setup slack is 0.282 ns with 16 pipelines and 0.367 ns with 64.*

With 64 pipelines the board computes forces 215 times per second at 8,192 bodies and 56 at 16,384. [Kernel design and build guide](docs/fpga.md).

## Performance

![Force evaluations per second against body count for GPU, CPU and VMK180](assets/performance.svg)

All lines are measured. [Method, data and feasibility at each size](docs/performance.md).

## Tests

```sh
npm test                 # physics, every scenario, and the Ethernet client with lost packets
npm run test:browser     # GPU against the reference, the live app, and board mode with a stand-in
cmake -S . -B build/native && cmake --build build/native && ctest --test-dir build/native    # FPGA kernel in plain C++
```

## Status and limits

- Developed and tested on one Windows machine with an NVIDIA GPU. Other systems should work but are untested.
- WebGPU is required, even for the CPU backends, because it draws the scene.
- The board has been tested on one VMK180 with 16 and 64 pipelines. Ethernet has been tested with a direct cable to one PC, in the board's first port only.
- Loading the board is temporary and never writes flash.

[Architecture](docs/architecture.md) · [Board guide](docs/board.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## License

[Apache-2.0](LICENSE). This independent project is not sponsored or endorsed by AMD.
