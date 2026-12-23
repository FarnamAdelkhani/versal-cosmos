# Physics

Each body feels the softened Newtonian pull of every other body:

$$\mathbf a_i = G \sum_{j \ne i} \frac{m_j(\mathbf r_j - \mathbf r_i)}{\left(|\mathbf r_j - \mathbf r_i|^2 + \varepsilon^2\right)^{3/2}}$$

Softening $\varepsilon$ keeps close encounters finite and treats each body as a small extended mass. Units are dimensionless, with $G = 1$ by default. Time advances with kick-drift-kick leapfrog, which is second order, time reversible and conserves energy well over long runs.

## Backends

| Backend | Method | Precision | Force error |
|---|---|---|---|
| CPU, exact | All pairs | FP64 | Reference |
| GPU, exact | All pairs, summed in blocks of 256 | FP32 | RMS below 6e-7 against FP64 in the four test cases |
| CPU, Barnes-Hut | Octree, monopole cells, opening angle 0.6 | FP64 | RMS recorded per size in [`results.csv`](../benchmarks/results.csv) |
| FPGA kernel | All pairs | FP32 | See [fpga.md](fpga.md) |

"Exact" means no pair is approximated or skipped. Rounding and timestep error remain.

Block summation is deliberate. Adding small contributions to one running FP32 total next to a dominant attractor caused a visible momentum drift of about 5e-4 in the collision scene. Summing in blocks brought it to about 2e-7 at no measurable cost.

## Tests and tolerances

| Check | Tolerance | Reason |
|---|---|---|
| Two-body acceleration | 1e-15 | A few FP64 roundings |
| Net force, relative | 1e-14 | Pairs cancel to FP64 rounding |
| Circular orbit radius, 100 periods at 400 steps each | 2e-4 | Second-order timestep error |
| Convergence ratio when the step is halved | 4 ± 0.2 | Second-order method |
| Reverse integration | 1e-11 | FP64 rounding over 200 steps |
| Linear and angular momentum | 1e-14 | Conserved exactly by the method |
| Energy, random cluster, 500 steps | 1e-4 | Timestep error |
| Energy, each scenario, 200 steps | 2e-3 | Allows for close encounters at 512 bodies |
| GPU force against FP64 | RMS 2e-6 | About 30 FP32 roundings |
| GPU potential against FP64 | (256 + n/256) × 2⁻²⁴ | Worst-case bound for the block sum |
| Kernel force, scaled by the sum of pull magnitudes | 4e-6 | Observed worst 1.6e-6 at 4,096 bodies |
| Kernel inverse cube | 2.5e-7 | About two units in the last place |

The suite also covers zero-mass and coincident bodies, a mass ratio of 10¹⁸, seeded repeatability and rejection of invalid input.

## Limits

- Newtonian gravity only: no gas dynamics, dark matter halo, stellar evolution or relativity.
- Bodies in the galaxy scenes stand for groups of stars. With tens of thousands of bodies, two-body relaxation is far faster than in a real galaxy.
- Disk rotation speeds are set from a spherical estimate of the enclosed mass, so disks settle slightly at the start.
- GPU runs repeat bit for bit on the same device and driver. Different GPUs may round differently and diverge over time.
- Raising gravity or lowering softening without a smaller timestep reduces accuracy. Watch the energy drift reading.
