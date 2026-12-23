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

Every star above was moved by the board. The FPGA fabric computes gravity, and all four Arm cores have a job of their own.

### The board

The [VMK180](https://www.amd.com/en/products/adaptive-socs-and-fpgas/evaluation-boards/vmk180.html) is AMD's evaluation kit for the Versal Prime series. Its chip, the XCVM1802, puts Arm processors, FPGA fabric and memory controllers on one die and joins them with a hardened network on chip (NoC).

| On the board | What it offers | What COSMOS does with it |
|---|---|---|
| Application processors | 2 × Cortex-A72 at 1.4 GHz | One integrates the orbits. The other runs Ethernet and audits the forces. |
| Real-time processors | 2 × Cortex-R5F at 600 MHz | One runs a watchdog and the LEDs. The other tracks kinetic energy and momentum. |
| FPGA fabric | 1,968 DSP58, 899,840 LUTs, 967 block RAMs, 463 UltraRAMs | Gravity, at 250 MHz |
| Network on chip | Links processors, fabric and memory | Carries bodies to the kernel and forces back |
| DDR4 | 8 GB | Bodies, snapshots and the block the cores share |
| Ethernet | 3 ports | One direct cable to the PC |
| LPDDR4, PCIe Gen4 x8, QSFP28, SFP28, FMC+, HDMI | 8 GB of LPDDR4 and plenty of fast I/O | Not used yet |

This chip has no AI Engines, so all the arithmetic runs in ordinary FPGA fabric.

### The software running on it

There is no operating system and no vendor library. Each core boots its own small bare-metal program, and they cooperate through one 496-byte block of shared memory.

```mermaid
flowchart LR
  subgraph PC
    UI["Browser app<br>draws the stars"] <--> SRV["Local server<br>scripts/serve.js"]
  end
  subgraph V["VMK180"]
    A1["Cortex-A72 #1<br>Ethernet driver, FP64 audit"]
    S[("Shared block<br>DDR4, uncached")]
    A0["Cortex-A72 #0<br>commands, orbit integration"]
    K["FPGA fabric<br>64 gravity pipelines"]
    R0["Cortex-R5F #0<br>watchdog, LEDs"]
    R1["Cortex-R5F #1<br>energy, momentum"]
    A1 <--> S
    S <--> A0
    A0 -- "start, wait" --> K
    S <--> R0
    S <--> R1
  end
  SRV <-- "UDP, 1 Gb/s" --> A1
```

One step of 16,384 stars goes like this:

1. **The PC asks for a step.** Cortex-A72 #1 receives the packet and posts the command in the shared block.
2. **Cortex-A72 #0 moves every star** half a kick and one drift, then starts the FPGA.
3. **The fabric computes gravity.** It copies all the bodies into on-chip UltraRAM once, then works out all 268 million pairs in 17.7 ms.
4. **Cortex-A72 #0 finishes the kick** and publishes the new positions and velocities.
5. **Cortex-A72 #1 streams the snapshot to the PC.** The network controller reads the 512 KB straight from DDR4, so no processor copies it.

Meanwhile, Cortex-R5F #0 times the FPGA and stops any run that lasts over two seconds. After each command, Cortex-R5F #1 recomputes kinetic energy and momentum in double precision. The PC has the full snapshot 23 ms after asking.

### How much of the chip it uses

The complete 64-pipeline design, including AMD's base design:

| Resource | Used | Of the chip | |
|---|---:|---:|---|
| Arm cores | 4 of 4 | 100% | `████████████████████` |
| DSP58 | 960 | 49% | `██████████░░░░░░░░░░` |
| Block RAM | 104 | 11% | `██░░░░░░░░░░░░░░░░░░` |
| Registers | 139,630 | 8% | `██░░░░░░░░░░░░░░░░░░` |
| LUTs | 37,917 | 4% | `█░░░░░░░░░░░░░░░░░░░` |
| UltraRAM | 8 | 2% | `░░░░░░░░░░░░░░░░░░░░` |

*Vivado figures after placement.* DSP blocks are the limit: each pipeline needs 15. **A 256-pipeline version is in progress.** It needs only 7 DSPs per pipeline and is designed to use 92% of them. It passes simulation but has not run on the board yet.

### Fun facts

- **64 star pairs every 4 nanoseconds.** In that time, light travels about 1.2 meters.
- **About 318 billion floating-point operations per second** at 16,384 bodies, counting 21 for each pair.
- **A 250 MHz circuit beats a 1.4 GHz processor by 164 times.** That is the fabric against one Cortex-A72 running a vector loop at 8,192 bodies.
- **Everything the four cores run fits in 180 KB.** Each Cortex-R5F program is under 6 KB.
- **Memory is barely needed.** Each body is read once and written once per pass. At 60 passes a second, that is only 31 MB/s for 16,384 bodies.
- **Lost packets change nothing.** With a tenth of all packets dropped on purpose, the results are identical to the last bit.
- **The board checks itself.** On request, a Cortex-A72 recomputes the FPGA's forces in double precision and reports the error.
- **It is safe to try.** The image loads over JTAG and never touches flash, so a power cycle brings back whatever was there before.

### Measured speed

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

**[Build it and run it on your board](docs/board.md)**, or read [how the kernel works](docs/fpga.md).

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
