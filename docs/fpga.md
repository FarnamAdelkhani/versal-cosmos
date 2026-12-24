# FPGA kernel

The kernel computes softened gravitational acceleration for up to 65,536 bodies. It targets the XCVM1802 on the VMK180, which has no AI Engines, so all arithmetic runs in DSP58 blocks and logic.

**Status:** four 64-pipeline kernels run on a VMK180 at 300 MHz and pass every check. See [Running on the VMK180](board.md). The kernel is co-simulated at 4 and 64 pipelines, and routed on its own at 16 and 64.

## Data flow

```mermaid
flowchart LR
  DDR[(Bodies in memory)] -- "AXI read, once per call" --> U[Body cache, UltraRAM]
  U -- "fill one tile" --> I[Target registers, P x 8]
  U -- "one source body every 8 clocks" --> P
  I --> P[P pipelines, 1 interaction per clock each]
  P --> A[Block sums and totals, P x 8]
  A -- "scale by G, AXI write" --> O[(Accelerations)]
```

1. **Load.** All bodies are copied once into UltraRAM.
2. **Fill.** A tile of `P × 8` target bodies is loaded, eight per pipeline.
3. **Compute.** Each source body is broadcast to every pipeline and held for eight clocks while each pipeline works through its eight targets.
4. **Drain.** The tile's accelerations are scaled by G and written out.

Several kernels can share one system: each is given its own range of targets and sums over every body. The board uses four.

Interleaving eight targets solves the usual floating-point accumulation problem. An FP32 adder takes several clocks, so adding to the same total every clock would stall. Here each total is revisited every eighth clock, which lets the loop start a new interaction every clock.

It also makes external bandwidth almost irrelevant: each kernel reads each body once per pass. With four kernels, 16,384 bodies and 120 passes per second, that is 157 MB/s including the results. **The design is limited by compute, not memory.**

## Seven DSP blocks per pipeline

The first version used 15 DSP blocks per pipeline, which would have stopped at 131 pipelines. This one uses 7:

| Work | DSP58 | How |
|---|---:|---|
| Three subtractions | 0 | Logic |
| $r^2$ with softening | 3 | Fused multiply-add |
| $x^{-3/2}$ | 0 | Table and integer arithmetic in logic |
| Mass times $x^{-3/2}$ | 1 | Multiplier |
| Three force sums | 3 | Fused multiply-accumulate |

Each kernel spends three more on scaling by G. DSP blocks and logic now fill up together, at 92% of the DSPs and 91% of the slices.

$x^{-3/2}$ comes from a 512-interval quadratic table. The exponent is handled exactly and only the mantissa is looked up. The largest relative error is 1.0e-7. Every pipeline has its own copy of the table in one block RAM, because a shared one would be read too often.

## Numerical error

Measured in software on a body set with one dominant attractor, against extended precision. Reproduce with the `precision_study` CMake target; the full table is in [`precision.csv`](../benchmarks/precision.csv).

| RMS error | 1,024 bodies | 16,384 bodies | 65,536 bodies |
|---|---:|---:|---:|
| One FP32 total (first version) | 6.8e-7 | 2.7e-6 | 9.5e-6 |
| FP32 totals in blocks of 256 (**built**) | 3.0e-7 | 3.2e-7 | 4.2e-7 |
| FP64 total | 6.5e-8 | 5.3e-8 | 5.4e-8 |

A single FP32 total loses accuracy as it grows. The kernel sums 256 sources at a time and adds each block to the totals in the background, so blocks cost no extra clocks except a short wait at the end of a tile. On the board, the second A72 measured the RMS error that software emulation predicts, to within 1.1%, at every size tested.

## Resources

| Pipelines | Clock, met | Setup slack | Hold slack | DSP58 | LUT | FF | BRAM18 | UltraRAM |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 16 | 400 MHz | 0.168 ns | 0.010 ns | 115 | 37,772 | 46,913 | 69 | 30 |
| 64 | 350 MHz | 0.059 ns | 0.010 ns | 451 | 143,827 | 175,887 | 165 | 30 |

*Vivado results after routing, for one kernel alone (out of context). Results for the complete board design are in [the board guide](board.md#measured-results).*

UltraRAM holds the bodies, 65,536 per kernel. The four kernels are synthesized for 350 MHz and run at 300, because a nearly full chip needs the margin.

## Interface

`int cosmos_force(const body_t *in, accel_t *out, int n, int first, int count, float eps2, float g)`

The kernel computes `count` targets starting at `first`, which must be a multiple of the tile size, against all `n` bodies. Two AXI4 masters carry bodies in and accelerations out, 128 bits per element. Both structures are aligned to 16 bytes: without that, HLS moves them one word at a time, which cost the first version about 10 clocks per body. Scalars and control use AXI4-Lite. The return value is 0 on success, 1 for a bad body count or target range, 2 for a softening outside 2⁻⁴⁰ to 2⁴⁰, and 3 for a non-finite G. Invalid calls access no memory. The host must check that body values are finite.

## Build

You need Vitis and Vivado 2026.2 with XCVM1802 support. The script looks in `C:\AMD\2026.2\Vitis`; pass `-Vitis` for another location.

```powershell
.\hardware\scripts\hls.ps1 -PE 16                            # C simulation and synthesis
.\hardware\scripts\hls.ps1 -PE 4 -Flow csim,csynth,cosim     # RTL co-simulation
.\hardware\scripts\hls.ps1 -PE 64 -MHz 350 -Flow csynth,impl  # out-of-context place and route
python hardware\scripts\collect.py                           # gather reports into hardware\results.json
```

On Linux, set `COSMOS_PE` and `COSMOS_FLOW`, then run `vitis-run --mode hls --tcl hardware/scripts/hls.tcl`.

The kernel is also plain C++14, so it can be tested without AMD tools:

```sh
cmake -S . -B build/native && cmake --build build/native && ctest --test-dir build/native
```
