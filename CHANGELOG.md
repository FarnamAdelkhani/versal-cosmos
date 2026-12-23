# Changelog

## 0.1.0, unreleased

First engineering release.

- Interactive N-body simulation in the browser with seven scenarios
- Exact WebGPU backend, exact FP64 CPU reference and Barnes-Hut CPU backend
- HDR renderer with world-space trails, bloom and weak-field lensing effect
- Parameterizable HLS force kernel for XCVM1802, verified by RTL co-simulation at 4 pipelines and routed out of context at 16 pipelines, meeting 250 MHz
- Physics, kernel and browser tests; desktop benchmarks; FPGA cycle model
