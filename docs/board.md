# Running on the VMK180

The board image uses the FPGA fabric and all four Arm cores. Each core runs its own bare-metal program with no operating system or vendor library.

```mermaid
flowchart LR
  PC[Host: scripts/board.js] <-- "Ethernet" --> A1
  PC <-. "JTAG fallback" .-> M[(Shared DDR4)]
  M <--> A0["Cortex-A72 #0<br>orbits, kernel control, serial log"]
  A0 -- "start, wait" --> K["4 FPGA force kernels<br>256 pipelines, 300 MHz"]
  K <-- "network on chip" --> D[(DDR4 bodies)]
  A0 <--> D
  M <--> A1["Cortex-A72 #1<br>Ethernet, FP64 audit, NEON timing"]
  M <--> R0["Cortex-R5F #0<br>watchdog, LEDs"]
  M <--> R1["Cortex-R5F #1<br>energy and momentum"]
```

| Processor | Job |
|---|---|
| Cortex-A72 #0 | Takes host commands, integrates orbits and runs the kernels |
| Cortex-A72 #1 | Runs the Ethernet link. On request, recomputes forces in FP64, reports the kernels' error, and times the same loop in NEON FP32. Above 8,192 bodies it checks an even sample of the targets |
| Cortex-R5F #0 | Stops a kernel run that lasts over two seconds, and blinks one LED per core while that core is making progress |
| Cortex-R5F #1 | Computes mass, momentum, angular momentum, kinetic energy and center of mass in FP64 after each command |
| Fabric | Computes all accelerations |

## Build and run

You need a VMK180 connected over USB, Vitis and Vivado 2026.2, Python and Node.js. The board design starts from AMD's UG1305 example, which the script downloads and checks.

```powershell
.\hardware\scripts\hls.ps1 -PE 64 -MHz 350 -Flow csynth,impl   # kernel IP
.\hardware\board\board.ps1 hardware -PE 256             # FPGA image: four kernels at 300 MHz
.\hardware\board\board.ps1 software -PE 256             # four processor programs and boot image
.\hardware\board\board.ps1 load -PE 256                 # reset the board and load over JTAG
node hardware\board\validate.js                         # test everything on the board
npm run board                                           # start the app with the board attached
```

The full image took about five hours to build here, with another build running beside it, and its Vivado process peaked at about 19 GB of memory. For a quicker first try, use `-PE 16` in every step and leave out `-MHz 350`. That is one kernel at 250 MHz.

In the app, choose **VMK180 FPGA** under Compute. **Audit forces** asks the second A72 to check the kernel's current output.

Loading resets the board and is temporary: it never writes flash, and a power cycle restores the previous boot image. It needs an AMD `hw_server` listening on port 3121. A serial terminal on the board's first UART at 115200 baud shows each core starting and each command.

## Connect Ethernet

Run a cable from the PC straight to the board. Nothing needs setting up: with no router on the cable, Windows gives its port a 169.254.x.x address by itself, and the board answers at `169.254.77.180`. This can take a minute after plugging in.

```powershell
ping 169.254.77.180
```

`npm run board` prints which link it found, and uses JTAG when the board does not answer over Ethernet. Set `COSMOS_BOARD` if you build the programs with another address (`NET_IP` in [`net.h`](../hardware/board/sw/net.h)).

The second A72 runs a small driver for the board's own Ethernet controller, with no network library. It answers ARP and ping, and gives the PC the same memory access and commands as JTAG through UDP packets. Snapshots go from DDR4 to the cable without passing through a processor. The PC repeats any request that is not answered, and the board never runs a repeated command twice. Linux caps receive buffers at about 200 KB by default, smaller than one snapshot of 16,384 bodies, so expect repeats there unless you raise `net.core.rmem_max` to 8 MB. The board link itself has only been tested on Windows.

## Measured results

One VMK180, December 2026. Kernel time for one full force calculation. Times come from the board's 100 MHz system counter, which agreed with the host clock to within 0.1% over three seconds. Data: [`results.json`](../hardware/board/results.json).

| Bodies | First version, 64 at 250 MHz | Now, 256 at 300 MHz | Pairs per second | Whole step on the board | One A72 core, NEON FP32 |
|---:|---:|---:|---:|---:|---:|
| 1,024 | 0.125 ms | 0.039 ms | 26.8 G | 0.053 ms | 12.0 ms |
| 2,048 | 0.380 ms | 0.074 ms | 56.6 G | 0.103 ms | |
| 4,096 | 1.282 ms | 0.256 ms | 65.7 G | 0.308 ms | 192.1 ms |
| 8,192 | 4.662 ms | 0.946 ms | 71.0 G | 1.047 ms | 767.9 ms |
| 16,384 | 17.71 ms | 3.636 ms | 73.8 G | 3.835 ms | |
| 32,768 | | 14.26 ms | 75.3 G | 14.68 ms | |
| 65,536 | | 56.42 ms | 76.1 G | 57.38 ms | |

- **Checks:** all 35 pass.
- **Timing:** the complete design meets 300 MHz with 0.024 ns of setup slack and 0.009 ns of hold slack. All 1,078,658 nets are routed.
- **Size, including the AMD base design, after routing:** 1,804 DSP58 (92%), 102,350 slices (91%), 579,744 LUTs (64%), 702,506 registers (39%), 332 block RAMs (34%) and 120 UltraRAMs (26%).
- **Forces:** all seven golden vectors match FP64 within the simulation tolerance; the largest error is 4.3e-7.
- **Audit:** 3.1e-7, 2.7e-7 and 3.0e-7 RMS at 1,024, 4,096 and 8,192 bodies, relative to each body's own acceleration, and 4.5e-7 on a sample of 1,024 targets at 65,536. Software emulation of the same sums predicts each to within 1.1%.
- **Orbits:** after 1,000 steps at 1,024 bodies, energy drift is 1.3e-4 and momentum drift 1e-7.
- **Overhead:** integration on the A72 adds 5% per step at 16,384 bodies and 2% at 65,536.
- **Watchdog:** stops a stalled run after 2 s, and the next command works.
- **Temperature:** the on-chip sensor read 43 °C idle and at most 66 °C so far, during a long run at 65,536 bodies.
- **In the app, over Ethernet:** 120 steps per second up to 16,384 bodies, 63 at 32,768 and 17 at 65,536, all at 60 frames per second. JTAG is far slower.

The NEON figure is one A72 core running a straightforward vector loop, not a tuned library.

### Ethernet

Measured on the PC, median of single steps. Each returns every position and velocity.

| Bodies | Step on the board | Step and full snapshot at the PC |
|---:|---:|---:|
| 1,024 | 0.06 ms | 0.52 ms |
| 4,096 | 0.32 ms | 1.70 ms |
| 8,192 | 1.07 ms | 3.65 ms |
| 16,384 | 3.88 ms | 8.77 ms |
| 32,768 | 14.80 ms | 24.36 ms |
| 65,536 | 57.72 ms | 76.16 ms |

From 16,384 bodies up, the app asks for the next step while a snapshot is still on its way, and the board computes while it sends. One step then costs whichever of the two takes longer, not both.

A small request and its answer take 0.11 ms. Bulk reads reach 108 MB/s, close to the limit of gigabit Ethernet. The checks also drop a tenth of all packets on purpose and get bit-identical results, and send malformed packets that must change nothing.

## How it fits together

The host writes a command to a small shared block in DDR4 at `0x40000000`, with its sequence number last. The layout is defined once in [`shared.h`](../hardware/board/sw/shared.h) and mirrored in [`board.js`](../scripts/board.js). This region is uncached on every core, so no cache maintenance is needed between processors. The A72 keeps its working copy of the bodies in cached memory and flushes it around each kernel run.

The board keeps two copies of the bodies for sending. It fills one while the other goes out, so a snapshot never changes halfway. The page plays the snapshots back on a steady clock, a few behind the newest, so motion stays even when they arrive unevenly.

## Limits

- **The Ethernet link has no login or encryption.** Anything on the same cable can control the simulation, so connect the board directly to the PC rather than to a shared network.
- **Only gigabit links are used**, and only the first port has been tested.
- **A watchdog stop needs a reload** if a kernel itself has hung, because the image has no separate kernel reset.
- **Memory contents are not protected** between cores. This is a demonstrator, not a safety design.
