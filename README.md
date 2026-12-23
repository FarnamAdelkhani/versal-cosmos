<p align="center"><img src="assets/logo.svg" alt="COSMOS" width="560"></p>

<p align="center"><b>Colliding galaxies in your browser, with every star pulling on every other star.<br>And a gravity accelerator for the AMD Versal VMK180.</b></p>

<p align="center">
<a href="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml"><img src="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0 license"></a>
</p>

![Two spiral galaxies in a close encounter, pulling out long tidal tails](assets/screenshots/hero.jpg)

COSMOS is a real-time gravitational N-body simulator. On a desktop RTX 4080 SUPER it runs 32,768 bodies at 60 frames and 120 physics steps per second, computing all 1.07 billion pairs at every step. The tidal tails above are not animated or scripted. They come out of the gravity.

The second half of the project is a force kernel written for FPGA fabric. It is verified in RTL simulation, and the 16-pipeline version meets timing at 250 MHz after routing, but **it has not run on a board yet**, and the app does not need one.

## Run it

You need [Node.js](https://nodejs.org) 22 or later and a browser with WebGPU, such as current Chrome or Edge. There is nothing to install or build.

```sh
git clone https://github.com/FarnamAdelkhani/versal-cosmos.git
cd versal-cosmos
npm start
```

Open http://localhost:8180. The app picks a body count to suit your GPU. Drag to orbit, scroll to zoom, press `1` to `7` for scenarios and `H` to hide the interface.

![A collision from first approach to tidal tails](assets/collision.gif)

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

*Vivado results after routing, for the kernel alone (out of context). A full board design will be harder to close. Only the sizes listed here have been routed.*

If 64 pipelines reach 250 MHz on a board, which is not yet shown, the cycle model projects 231 updates per second at 8,192 bodies and 59 at 16,384. A desktop RTX 4080 SUPER is faster from about 2,000 bodies up. [Kernel design and build guide](docs/fpga.md).

## Performance

![Force evaluations per second against body count for GPU, CPU and projected FPGA](assets/performance.svg)

GPU and CPU lines are measured. The FPGA line is a projection. [Method, data and feasibility at each size](docs/performance.md).

## Tests

```sh
npm test                 # physics: orbits, conservation, edge cases, every scenario
npm run test:browser     # GPU against the reference, and the live app
cmake -S . -B build/native && cmake --build build/native && ctest --test-dir build/native    # FPGA kernel in plain C++
```

## Status and limits

- Developed and tested on one Windows machine with an NVIDIA GPU. Other systems should work but are untested.
- WebGPU is required, even for the CPU backends, because it draws the scene.
- The FPGA kernel is not connected to the app and has no board design or driver. That is [next on the roadmap](docs/roadmap.md).

[Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## License

[Apache-2.0](LICENSE). This independent project is not sponsored or endorsed by AMD.
