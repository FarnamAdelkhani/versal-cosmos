# Changelog

## 0.1.0, unreleased

First engineering release.

- Interactive N-body simulation in the browser with seven scenarios
- Exact WebGPU backend, exact FP64 CPU reference and Barnes-Hut CPU backend
- HDR renderer with world-space trails, bloom and weak-field lensing effect
- Parameterizable HLS force kernel for XCVM1802, verified by RTL co-simulation at 4 and 64 pipelines and routed at 16 and 64, meeting 250 MHz
- VMK180 images with 16 and 64 pipelines and bare-metal programs on both Cortex-A72 and both Cortex-R5F cores, run on a real board; all functional checks pass
- VMK180 option in the app, linked over gigabit Ethernet or JTAG
- Physics, kernel and browser tests; desktop benchmarks; FPGA cycle model
