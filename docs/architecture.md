# Architecture

COSMOS has two halves that share one definition of the physics: a browser application that simulates and renders on the desktop, and a force kernel for the programmable logic of the AMD Versal VMK180. They connect over Ethernet, or JTAG without the cable: the app can hand a scenario to the board and display what comes back. The board side is described in [Running on the VMK180](board.md).

```mermaid
flowchart LR
  S[Seeded scenario] --> B[Body state]
  subgraph Desktop
    B --> G[WebGPU, exact FP32]
    B --> C[CPU, exact FP64]
    B --> T[CPU, Barnes-Hut]
    G --> R[HDR renderer]
    C --> R
    T --> R
  end
  C -- golden vectors --> V[Kernel testbench]
  subgraph Kernel
    H[HLS C++] --> V
    H --> RTL[Generated RTL]
    RTL -- co-simulation --> V
  end
```

| Path | Purpose |
|---|---|
| [`engine/physics`](../engine/physics) | FP64 reference, leapfrog, diagnostics, Barnes-Hut. No dependencies. |
| [`engine/compute`](../engine/compute) | WebGPU compute pipelines |
| [`engine/scenarios`](../engine/scenarios) | Initial conditions, all seeded |
| [`engine/rendering`](../engine/rendering) | Sprites, trails, lensing, bloom, tone mapping, camera |
| [`app`](../app) | Page, controls, main loop |
| [`hardware/hls`](../hardware/hls) | Synthesizable kernel and its generated table |
| [`hardware/testbench`](../hardware/testbench) | Testbench, golden vectors, precision study |
| [`hardware/board`](../hardware/board) | VMK180 design, programs for the four Arm cores, loader and on-board tests |
| [`scripts/board.js`](../scripts/board.js) | Host link used by the app and the tests: JTAG, and the choice of link |
| [`scripts/ethernet.js`](../scripts/ethernet.js) | The same interface over Ethernet, with repeats for lost packets |
| [`hardware/scripts`](../hardware/scripts) | HLS and implementation flow, report collection |
| [`benchmarks`](../benchmarks) | Measurements, cycle model, chart |

## Conventions

A body is four values: x, y, z and mass. The same layout is used for the JavaScript arrays, the WebGPU buffers and the kernel's 128-bit AXI beat, so the host link needs no conversion. Accelerations are four values as well. The desktop backends put the potential in the fourth; the kernel writes zero.

Each GPU step is one compute pass: kick and drift, forces, kick. Positions stay on the GPU and the renderer reads the same buffers. About once a second the state is copied back to compute energy and momentum in FP64.

## Rendering

Every star you see is a simulated body, drawn additively into a 16-bit float target. Trails are past positions in world space, so they stay correct as the camera moves. Gas glow is a wide halo carried by one body in three. Bloom is a six-level blur chain, and the final image uses the asinh stretch common in astronomical imaging. The 2,600 background stars are decoration and take no part in the physics.

In Event Horizon, bodies behind the attractor are drawn at the image positions given by the weak-field thin-lens equation. This changes only where they are drawn. It is not a general relativistic simulation.
