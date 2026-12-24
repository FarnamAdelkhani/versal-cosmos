# Changelog

## 0.1.0, unreleased

First engineering release.

- Interactive N-body simulation in the browser with seven scenarios
- Exact WebGPU backend, exact FP64 CPU reference and Barnes-Hut CPU backend
- HDR renderer with world-space trails, bloom and weak-field lensing effect
- Parameterizable HLS force kernel for XCVM1802 with 7 DSP blocks per pipeline and block summation, verified by RTL co-simulation at 4 and 64 pipelines
- VMK180 image with 256 pipelines at 300 MHz, using 92% of the DSP blocks and measured at 76 billion interactions per second, with bare-metal programs on both Cortex-A72 and both Cortex-R5F cores; all 35 on-board checks pass
- VMK180 option in the app, linked over gigabit Ethernet or JTAG, for up to 65,536 bodies
- Physics, kernel and browser tests; desktop benchmarks; FPGA cycle model
