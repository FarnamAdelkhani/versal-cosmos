# FPGA kernel

The kernel computes softened gravitational acceleration for up to 16,384 bodies. It targets the XCVM1802 on the VMK180, which has no AI Engines, so all arithmetic runs in DSP58 blocks and logic.

**Status:** the 16- and 64-pipeline kernels run on a VMK180 at 250 MHz and pass every functional check. See [Running on the VMK180](board.md). It is synthesized at 4 to 64 pipelines, co-simulated at 4 and 64, and routed on its own at 16 and 64.

## Data flow

```mermaid
flowchart LR
  DDR[(Bodies in memory)] -- "AXI read, once per call" --> U[Body cache, UltraRAM]
  U -- "fill one tile" --> I[Target registers, P x 8]
  U -- "one source body every 8 clocks" --> P
  I --> P[P pipelines, 1 interaction per clock each]
  P --> A[Accumulators, P x 8]
  A -- "scale by G, AXI write" --> O[(Accelerations)]
```

1. **Load.** All bodies are copied once into UltraRAM.
2. **Fill.** A tile of `P × 8` target bodies is loaded, eight per pipeline.
3. **Compute.** Each source body is broadcast to every pipeline and held for eight clocks while each pipeline works through its eight targets.
4. **Drain.** The tile's accelerations are scaled by G and written out.

Interleaving eight targets solves the usual floating-point accumulation problem. An FP32 adder takes several clocks, so adding to the same total every clock would stall. Here each total is revisited every eighth clock, which lets the loop start a new interaction every clock.

It also makes external bandwidth almost irrelevant: each body is read once and written once per call. At 16,384 bodies and 60 updates per second that is 31 MB/s. **The design is limited by compute, not memory.**

## Inverse cube

Every interaction needs $x^{-3/2}$. A square root and divider would do it, but the kernel uses a 256-interval quadratic table instead. The exponent is handled exactly and only the mantissa is looked up.

| Variant at 16 pipelines | DSP58 | LUT | BRAM18 | Max error of $x^{-3/2}$ |
|---|---:|---:|---:|---:|
| Table (default) | 240 | 22,163 | 60 | 1.21e-7 |
| Square root and divide | 192 | 40,135 | 12 | 1.41e-7 |

The table spends 48 DSPs and 48 block RAMs to save about 18,000 LUTs, and is slightly more accurate. Both variants pass the same tests. Resources are synthesis estimates.

## Numerical error

Measured in software on a body set with one dominant attractor, against extended precision. Reproduce with the `precision_study` CMake target; the full table is in [`precision.csv`](../benchmarks/precision.csv).

| Design at 16,384 bodies | RMS error | Max error |
|---|---:|---:|
| Table, one FP32 total (**built**) | 2.7e-6 | 8.6e-6 |
| Square root and divide, one FP32 total | 2.7e-6 | 8.7e-6 |
| Table, FP32 totals in blocks of 256 | 3.2e-7 | 1.4e-6 |
| Table, FP64 total | 5.8e-8 | 2.4e-7 |

On the board, the second A72 measured the same RMS error as software emulation of a single FP32 total, to within 0.2%, at 1,024, 4,096 and 8,192 bodies.

The table adds no measurable error. The single FP32 total dominates, and block summation would cut it about eightfold for one extra adder per axis. That is the next kernel change on the [roadmap](roadmap.md).

## Resources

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

*Vivado results after routing, for the kernel alone (out of context). Results for the complete board design are in [the board guide](board.md).*

## Interface

`int cosmos_force(const body_t *in, accel_t *out, int n, float eps2, float g)`

Two AXI4 masters carry bodies in and accelerations out, 128 bits per element. Scalars and control use AXI4-Lite. The return value is 0 on success, 1 for a body count outside 1 to 16,384, 2 for a softening outside 2⁻⁴⁰ to 2⁴⁰, and 3 for a non-finite G. Invalid calls access no memory. The host must check that body values are finite.

## Build

You need Vitis and Vivado 2026.2 with XCVM1802 support. The script looks in `C:\AMD\2026.2\Vitis`; pass `-Vitis` for another location.

```powershell
.\hardware\scripts\hls.ps1 -PE 16                            # C simulation and synthesis
.\hardware\scripts\hls.ps1 -PE 4 -Flow csim,csynth,cosim     # RTL co-simulation
.\hardware\scripts\hls.ps1 -PE 64 -Flow csynth,impl          # out-of-context place and route
python hardware\scripts\collect.py                           # gather reports into hardware\results.json
```

On Linux, set `COSMOS_PE` and `COSMOS_FLOW`, then run `vitis-run --mode hls --tcl hardware/scripts/hls.tcl`.

The kernel is also plain C++14, so it can be tested without AMD tools:

```sh
cmake -S . -B build/native && cmake --build build/native && ctest --test-dir build/native
```
