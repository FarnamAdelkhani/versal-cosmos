# Performance

![Force evaluations per second against body count](../assets/performance.svg)

Three kinds of number appear here, and they are not interchangeable:

- **Measured:** timed on a desktop. Not VMK180 results.
- **Tool report:** from HLS synthesis, co-simulation or Vivado.
- **Projection:** from the cycle model below.

No FPGA speed has been measured on hardware, and this project makes no claim that the FPGA beats the GPU.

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

## FPGA projection

One pipeline completes one interaction per clock, so a full evaluation takes about $N^2/P$ clocks. The complete model includes loading, tile fill, pipeline depth and draining:

$$C = 3N + \lceil N / 8P \rceil\,(8P + 8N + 43)$$

RTL co-simulation with 131 bodies checks the model at 4 pipelines (6,008 modelled, 6,252 simulated, 4% low). The remainder is mostly AXI latency, which matters less as N grows. Real DDR latency is not modelled.

Projected updates per second at 250 MHz, one evaluation per update:

| Bodies | Needed for 60 per second | 4 | 8 | 16 | 32 | 64 pipelines |
|---:|---:|---:|---:|---:|---:|---:|
| 1,024 | 0.06 G/s | 934 | 1,840 | 3,573 | 6,750 | 12,156 |
| 4,096 | 1.01 G/s | 59 | 118 | 234 | 462 | 896 |
| 8,192 | 4.03 G/s | 15 | 30 | 59 | 117 | 231 |
| 16,384 | 16.11 G/s | 4 | 7 | 15 | 30 | 59 |
| 32,768 | 64.42 G/s | 1 | 2 | 4 | 7 | 15 |

- **1,024 and 4,096 bodies:** easy. Sixteen pipelines are enough for both.
- **8,192:** 32 pipelines, with margin. Sixteen just miss.
- **16,384:** 64 pipelines reach 59 per second at 250 MHz, just short. They need about 256 MHz.
- **32,768:** out of reach. It needs 64 billion interactions per second, about four times what 64 pipelines provide, and a larger body cache. A tree or multipole method is the sensible route.

Each interaction takes 21 floating-point operations as built, so 64 pipelines at 250 MHz would perform 16 billion interactions or 336 billion operations per second.

## Reproduce

```sh
npm run bench                  # needs Chrome or Edge with WebGPU; writes results.json, results.csv and the chart
python benchmarks/model.py     # cycle model and feasibility tables
```
