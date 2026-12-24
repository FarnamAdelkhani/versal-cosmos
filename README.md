<p align="center"><img src="assets/logo.svg" alt="COSMOS" width="560"></p>

<p align="center"><b>Colliding galaxies in your browser, with every star pulling on every other star.<br>And a gravity accelerator for the AMD Versal VMK180.</b></p>

<p align="center"><a href="https://farnamadelkhani.github.io/versal-cosmos/"><b>▶ Try it live in your browser</b></a></p>

<p align="center">
<a href="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml"><img src="https://github.com/FarnamAdelkhani/versal-cosmos/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache 2.0 license"></a>
</p>

![Two spiral galaxies in a close encounter, pulling out long tidal tails](assets/screenshots/hero.jpg)

COSMOS is a real-time gravitational N-body simulator. On a desktop RTX 4080 SUPER it runs 32,768 bodies at 60 frames and 120 physics steps per second, computing all 1.07 billion pairs at every step. The tidal tails above are not animated or scripted. They come out of the gravity.

It also runs on real hardware. On an AMD VMK180, 256 gravity pipelines fill 92% of the FPGA's DSP blocks and compute 76 billion star pairs a second, while all four Arm cores integrate, audit and supervise. The same app shows the result. The board is optional.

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
| FPGA fabric | 1,968 DSP58, 899,840 LUTs, 967 block RAMs, 463 UltraRAMs | 256 gravity pipelines at 300 MHz |
| Network on chip | Links processors, fabric and memory | Carries bodies to the kernel and forces back |
| DDR4 | 8 GB | Bodies, snapshots and the block the cores share |
| Ethernet | 3 ports | One direct cable to the PC |
| LPDDR4, PCIe Gen4 x8, QSFP28, SFP28, FMC+, HDMI | 8 GB of LPDDR4 and plenty of fast I/O | Not used yet |

This chip has no AI Engines, so all the arithmetic runs in ordinary FPGA fabric.

### The software running on it

There is no operating system and no vendor library. Each core boots its own small bare-metal program, and they cooperate through one 496-byte block of shared memory.

```mermaid
flowchart TB
  UI["Browser app: draws the stars"] <--> SRV["Local server on the PC: scripts/serve.js"]
  SRV <-- "Ethernet, UDP at 1 Gb/s" --> A1
  subgraph V["VMK180"]
    A1["Cortex-A72 #1<br>Ethernet driver, FP64 audit"] <--> S[("Shared block in DDR4")]
    S <--> R0["Cortex-R5F #0<br>watchdog, LEDs"]
    S <--> A0["Cortex-A72 #0<br>commands, orbit integration"]
    S <--> R1["Cortex-R5F #1<br>energy, momentum"]
    A0 -- "start, wait" --> K["FPGA fabric<br>4 kernels, 256 gravity pipelines"]
  end
```

One step of 16,384 stars goes like this:

1. **The PC asks for a step.** Cortex-A72 #1 receives the packet and posts the command in the shared block.
2. **Cortex-A72 #0 moves every star** half a kick and one drift, then starts all four kernels.
3. **The fabric computes gravity.** Each kernel copies all the bodies into its own UltraRAM and takes a quarter of the stars. Together they work out all 268 million pairs in 3.6 ms.
4. **Cortex-A72 #0 finishes the kick** and publishes the new positions and velocities.
5. **Cortex-A72 #1 streams the snapshot to the PC.** The network controller reads the 512 KB straight from DDR4, so no processor copies it. The next step is already being computed.

Meanwhile, Cortex-R5F #0 times the FPGA and stops any run that lasts over two seconds. After each command, Cortex-R5F #1 recomputes kinetic energy and momentum in double precision. The PC has the full snapshot 8.8 ms after asking.

### How much of the chip it uses

The complete design, including AMD's base design:

| Resource | Used | Of the chip | |
|---|---:|---:|---|
| Arm cores | 4 of 4 | 100% | `████████████████████` |
| DSP58 | 1,804 | 92% | `██████████████████` |
| Logic slices | 102,350 | 91% | `██████████████████` |
| LUTs | 579,744 | 64% | `█████████████` |
| Registers | 702,506 | 39% | `████████` |
| Block RAM | 332 | 34% | `███████` |
| UltraRAM | 120 | 26% | `█████` |

*Vivado figures after routing.* A slice counts as used when any part of it is, so there are LUTs left but few empty slices. The design meets timing at 300 MHz with 0.024 ns to spare: this chip is close to full.

### Fun facts

- **256 star pairs every 3.3 nanoseconds.** In that time, light travels one meter.
- **About 1.5 trillion floating-point operations per second** at 65,536 bodies, counting the usual 20 for each pair.
- **A 300 MHz circuit beats a 1.4 GHz processor by 812 times.** That is the fabric against one Cortex-A72 running a vector loop at 8,192 bodies.
- **It keeps up with a big GPU on small systems.** Up to 4,096 bodies it computes forces faster than this project's WebGPU code does on an RTX 4080 SUPER. At 8,192 they tie, and beyond that the GPU wins.
- **Every DSP block does floating-point math.** All 1,804 run in the hardened single-precision mode that Versal added.
- **It stays cool.** The hottest on-chip reading so far is 66 °C, during a long run at 65,536 bodies.
- **Everything the four cores run fits in 184 KB.** Each Cortex-R5F program is under 6 KB.
- **Memory is barely needed.** At 16,384 bodies and 120 steps a second, the kernels move only 157 MB/s.
- **Lost packets change nothing.** With a tenth of all packets dropped on purpose, the results are identical to the last bit.
- **The board checks itself.** On request, a Cortex-A72 recomputes the FPGA's forces in double precision and reports the error.
- **It is safe to try.** The image loads over JTAG and never touches flash, so a power cycle brings back whatever was there before.

### How it got here

The board went from its first 16 pipelines to a nearly full chip in two days, 22 and 23 December 2026. Each stage removed whatever was slowing down the one before. All figures are for 16,384 stars, measured on the board:

| Stage | FPGA design | DSP blocks used | One gravity pass | Pairs per second | Live in the app |
|---|---|---:|---:|---:|---|
| **1. First light** | 16 pipelines, 250 MHz | 12% | 68.0 ms | 4.0 G | not recorded |
| **2. More pipelines** | 64 pipelines, 250 MHz | 49% | 17.7 ms | 15.2 G | under 2 updates a second |
| **3. Ethernet** | unchanged | 49% | 17.7 ms | 15.2 G | 37 steps a second |
| **4. Filling the chip** | 256 pipelines, 300 MHz | 92% | 3.6 ms | 73.8 G | 120 steps a second |

1. **First light.** The gravity kernel and all four Arm cores ran on the board, linked to the PC by the JTAG debug cable. **The limit was computing.**
2. **More pipelines.** Four times as many pipelines made gravity 3.8 times faster. The picture still updated less than twice a second, because JTAG took far longer to deliver each snapshot than the board took to compute it. **The limit was the cable.**
3. **Ethernet.** One Cortex-A72 became a network driver, and the same FPGA design went from a slideshow to 37 steps a second. Two limits were left: the board waited for each snapshot to leave before computing the next, and at 15 DSP blocks per pipeline the chip had room for only about twice as many.
4. **Filling the chip.** A new kernel needs 7 DSP blocks per pipeline, so four times as many fit. The board now computes while it sends. Summing in blocks also cut the force error at 8,192 stars from 1.1e-5 to 3.0e-7, and the largest system grew from 16,384 stars to 65,536.

From first light to now, one gravity pass is **18.7 times faster**. The next limits are the chip itself, which is close to full, and the network, which needs about 10 ms to send 32,768 stars. [What comes next](docs/roadmap.md).

### Measured speed

Time for one full force calculation, measured on the board. The 16- and 64-pipeline designs ran at 250 MHz and held up to 16,384 bodies.

| Bodies | 16 pipelines | 64 pipelines | **256 pipelines** | Pairs per second, 256 | One A72 core, NEON FP32 |
|---:|---:|---:|---:|---:|---:|
| 1,024 | 0.320 ms | 0.126 ms | **0.039 ms** | 26.8 G | 12.0 ms |
| 4,096 | 4.421 ms | 1.282 ms | **0.256 ms** | 65.7 G | 192.1 ms |
| 8,192 | 17.23 ms | 4.663 ms | **0.946 ms** | 71.0 G | 767.9 ms |
| 16,384 | 68.02 ms | 17.71 ms | **3.636 ms** | 73.8 G | |
| 32,768 | | | **14.26 ms** | 75.3 G | |
| 65,536 | | | **56.42 ms** | 76.1 G | |

All 35 [on-board checks](hardware/board/validate.js) pass.

Over a direct Ethernet cable, the app shows the full 120 steps a second up to 16,384 bodies, 63 at 32,768 and 17 at 65,536, always at 60 frames a second. Without the cable it falls back to JTAG, which is far slower.

**[Build it and run it on your board](docs/board.md)**, or read [how the kernel works](docs/fpga.md).

## The FPGA kernel

The kernel runs many pipelines side by side, each finishing one body-to-body interaction per clock. Five ideas make it work:

- **Eight interleaved targets per pipeline** hide the latency of floating-point addition, so no clock is wasted.
- **A table for $x^{-3/2}$** replaces the square root and divider.
- **Seven DSP blocks per pipeline**, down from 15. Fused multiply-add blocks do the sums, and logic does the subtractions and the table's arithmetic. This is what makes room for 256 pipelines.
- **Sums in blocks of 256** keep rounding errors small, however many bodies there are.
- **An on-chip body cache** means each kernel reads each body once per pass. Compute is the limit, not memory.

| Build | Clock, met | Setup slack | Hold slack | DSP58 | LUT | FF | UltraRAM |
|---|---:|---:|---:|---:|---:|---:|---:|
| One kernel, 16 pipelines | 400 MHz | 0.168 ns | 0.010 ns | 115 | 37,772 | 46,913 | 30 |
| One kernel, 64 pipelines | 350 MHz | 0.059 ns | 0.010 ns | 451 | 143,827 | 175,887 | 30 |
| **Complete board design, 4 × 64** | **300 MHz** | 0.024 ns | 0.009 ns | 1,804 | 579,744 | 702,506 | 120 |

*Vivado results after routing. The single kernels are routed alone (out of context).*

[Kernel design and build guide](docs/fpga.md).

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
- The 256-pipeline design has been tested on one VMK180. Ethernet has been tested with a direct cable to one PC, in the board's first port only.
- Loading the board is temporary and never writes flash.

[Architecture](docs/architecture.md) · [Board guide](docs/board.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## License

[Apache-2.0](LICENSE). This independent project is not sponsored or endorsed by AMD.
