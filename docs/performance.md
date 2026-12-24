# Performance

![Force evaluations per second against body count](../assets/performance.svg)

Three kinds of number appear here, and they are not interchangeable:

- **Measured:** timed on a desktop or on a VMK180, as labelled.
- **Tool report:** from HLS synthesis, co-simulation or Vivado.
- **Projection:** from the cycle model below.

**GPU against FPGA:** on this project's exact kernels, the VMK180 is faster up to 4,096 bodies, level at 8,192, and slower beyond that. At 65,536 bodies the GPU is 3.6 times faster. The GPU times include WebGPU's overhead for starting each pass, which weighs most on small systems.

## Measured on the desktop

Intel Core i9-12900K, GeForce RTX 4080 SUPER, Windows 11, Chrome, 22 December 2026. Median of repeated force evaluations on the collision scene. Other programs were running, including FPGA builds, so CPU figures may be slightly low. CPU backends are single-threaded JavaScript, not tuned native code.

| Bodies | GPU, exact | GPU interactions | CPU, exact | CPU, Barnes-Hut | Barnes-Hut RMS error |
|---:|---:|---:|---:|---:|---:|
| 1,024 | 0.12 ms | 9 G/s | 5.68 ms | 6.53 ms | 0.004525 |
| 2,048 | 0.23 ms | 18 G/s | 21.89 ms | 15.49 ms | 0.003851 |
| 4,096 | 0.46 ms | 36 G/s | 75.32 ms | 27.43 ms | 0.003979 |
| 8,192 | 0.94 ms | 71 G/s | 303.76 ms | 92.29 ms | 0.003805 |
| 16,384 | 2.10 ms | 128 G/s |  | 235.67 ms | 0.003616 |
| 32,768 | 4.40 ms | 244 G/s |  |  |  |
| 65,536 | 15.60 ms | 275 G/s |  |  |  |
| 131,072 | 64.40 ms | 267 G/s |  |  |  |

In the live app at 1920 × 1080, 32,768 bodies ran at 60 frames and 120 physics steps per second, with 4.2 ms per step and 0.24 ms to render.

## Measured on the VMK180

Kernel time, bodies in DDR4. [Method and other results](board.md#measured-results).

| Bodies | 256 pipelines at 300 MHz | Passes per second | Pairs per second | GPU, for comparison |
|---:|---:|---:|---:|---:|
| 1,024 | 0.039 ms | 25,575 | 26.8 G | 0.12 ms |
| 2,048 | 0.074 ms | 13,495 | 56.6 G | 0.23 ms |
| 4,096 | 0.256 ms | 3,914 | 65.7 G | 0.46 ms |
| 8,192 | 0.946 ms | 1,057 | 71.0 G | 0.94 ms |
| 16,384 | 3.636 ms | 275 | 73.8 G | 2.10 ms |
| 32,768 | 14.26 ms | 70 | 75.3 G | 4.40 ms |
| 65,536 | 56.42 ms | 18 | 76.1 G | 15.60 ms |

At 65,536 bodies the pipelines are busy 99% of the time: the ideal is 256 × 300 MHz = 76.8 billion pairs per second. At the usual 20 floating-point operations per pair, that is 1.5 trillion operations per second.

## Cycle model

One pipeline completes one pair per clock. With $K$ kernels, $P$ pipelines in all and tiles of $T = 8P/K$ targets, a force pass takes about

$$C = 120 + 2N + \left\lceil \frac{\lceil N/T \rceil}{K} \right\rceil (2T + 8N' + 137)$$

clocks. $N'$ is $N$, plus a few clocks when the last block is too short to hide the previous one being added to the totals. One of the two clocks per body is a cost seen only on the board, where the kernels share DDR4. It was fitted to one run.

RTL co-simulation at 512 bodies matches the model exactly with 4 pipelines and runs 3% longer with 64. On the board, every size from 512 to 65,536 bodies is within 2.2% of it.

| Updates per second | Largest system, one force pass per update |
|---:|---|
| 120 | 16,384 bodies, with more than twice the speed needed |
| 60 | 32,768 bodies, measured at 70 |
| 17 | 65,536 bodies |

A real-time 65,536 would need about 260 billion pairs per second, 3.4 times what this design delivers. A tree or multipole method is the sensible route.

## Reproduce

```sh
npm run bench                  # needs Chrome or Edge with WebGPU; writes results.json, results.csv and the chart
python benchmarks/model.py     # cycle model and feasibility tables
```
