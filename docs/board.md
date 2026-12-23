# Running on the VMK180

The board image uses the FPGA fabric and all four Arm cores. Each core runs its own bare-metal program with no operating system or vendor library.

```mermaid
flowchart LR
  PC[Host: scripts/board.js] <-- "JTAG" --> M[(Shared DDR4)]
  M <--> A0["Cortex-A72 #0<br>orbits, kernel control, serial log"]
  A0 -- "start, wait" --> K["FPGA force kernel<br>250 MHz"]
  K <-- "network on chip" --> D[(DDR4 bodies)]
  A0 <--> D
  M <--> A1["Cortex-A72 #1<br>FP64 audit, NEON timing"]
  M <--> R0["Cortex-R5F #0<br>watchdog, LEDs"]
  M <--> R1["Cortex-R5F #1<br>energy and momentum"]
```

| Processor | Job |
|---|---|
| Cortex-A72 #0 | Takes host commands, integrates orbits and runs the kernel |
| Cortex-A72 #1 | On request, recomputes every force in FP64, reports the kernel's error, and times the same loop in NEON FP32 |
| Cortex-R5F #0 | Stops a kernel run that lasts over two seconds, and blinks one LED per core while that core is making progress |
| Cortex-R5F #1 | Computes mass, momentum, angular momentum, kinetic energy and center of mass in FP64 after each command |
| Fabric | Computes all accelerations |

## Build and run

You need a VMK180 connected over USB, Vitis and Vivado 2026.2, Python and Node.js. The board design starts from AMD's UG1305 example, which the script downloads and checks.

```powershell
.\hardware\scripts\hls.ps1 -PE 16 -Flow csynth,impl    # kernel IP
.\hardware\board\board.ps1 hardware -PE 16             # FPGA image
.\hardware\board\board.ps1 software -PE 16             # four processor programs and boot image
.\hardware\board\board.ps1 load -PE 16                 # reset the board and load over JTAG
node hardware\board\validate.js 16                     # test everything on the board
npm run board                                          # start the app with the board attached
```

In the app, choose **VMK180 FPGA** under Compute. **Audit forces** asks the second A72 to check the kernel's current output.

Loading resets the board and is temporary: it never writes flash, and a power cycle restores the previous boot image. It needs an AMD `hw_server` listening on port 3121. A serial terminal on the board's first UART at 115200 baud shows each core starting and each command.

## Measured results

One VMK180, 16 pipelines, 22 December 2026. Times come from the board's 100 MHz system counter, which agreed with the host clock to within 1% over three seconds. Data: [`results.json`](../hardware/board/results.json).

| Bodies | Kernel time | Forces per second | Interactions | One A72 core, NEON FP32 |
|---:|---:|---:|---:|---:|
| 1,024 | 0.320 ms | 3,123 | 3.3 G/s | 12.0 ms |
| 2,048 | 1.163 ms | 860 | 3.6 G/s | |
| 4,096 | 4.422 ms | 226 | 3.8 G/s | 192.0 ms |
| 8,192 | 17.23 ms | 58 | 3.9 G/s | 766.8 ms |
| 16,384 | 68.02 ms | 15 | 4.0 G/s | |

- **Timing:** the complete design meets 250 MHz, with 0.282 ns setup and 0.010 ns hold slack.
- **Size:** 240 DSP58, 8 UltraRAM, 32 block RAM, 16,455 LUT and 43,512 registers, including the AMD base design.
- **Forces:** all seven golden vectors match FP64 within the simulation tolerance; the largest error is 6.5e-7.
- **Audit at 8,192 bodies:** 1.07e-5 RMS relative to each body's own acceleration, the same as software emulation of FP32 accumulation.
- **Orbits:** after 1,000 steps at 1,024 bodies, energy drift is 1.3e-4 and momentum drift 7e-7.
- **Overhead:** integration on the A72 adds 0.7% to 3% per step from 4,096 bodies up.
- **Watchdog:** stops a stalled run after 2.00 s, and the next command works.
- **In the app:** 4,096 bodies at about 120 steps per second and 60 frames per second.

The NEON figure is one A72 core running a straightforward vector loop, not a tuned library.

## How it fits together

The host writes a command to a small shared block in DDR4 at `0x40000000`, with its sequence number last. The layout is defined once in [`shared.h`](../hardware/board/sw/shared.h) and mirrored in [`board.js`](../scripts/board.js). This region is uncached on every core, so no cache maintenance is needed between processors. The A72 keeps its working copy of the bodies in cached memory and flushes it around each kernel run.

The page asks for a batch of steps, waits, and eases between the snapshots that come back. JTAG is slow, so the display shows far fewer updates than the board computes.

## Limits

- **JTAG is the bottleneck.** Reading the positions of 16,384 bodies takes about 0.2 s.
- **A watchdog stop needs a reload** if the kernel itself has hung, because the image has no separate kernel reset.
- **Memory contents are not protected** between cores. This is a demonstrator, not a safety design.
