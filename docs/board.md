# Running on the VMK180

The board image uses the FPGA fabric and all four Arm cores. Each core runs its own bare-metal program with no operating system or vendor library.

```mermaid
flowchart LR
  PC[Host: scripts/board.js] <-- "Ethernet" --> A1
  PC <-. "JTAG fallback" .-> M[(Shared DDR4)]
  M <--> A0["Cortex-A72 #0<br>orbits, kernel control, serial log"]
  A0 -- "start, wait" --> K["FPGA force kernel<br>250 MHz"]
  K <-- "network on chip" --> D[(DDR4 bodies)]
  A0 <--> D
  M <--> A1["Cortex-A72 #1<br>Ethernet, FP64 audit, NEON timing"]
  M <--> R0["Cortex-R5F #0<br>watchdog, LEDs"]
  M <--> R1["Cortex-R5F #1<br>energy and momentum"]
```

| Processor | Job |
|---|---|
| Cortex-A72 #0 | Takes host commands, integrates orbits and runs the kernel |
| Cortex-A72 #1 | Runs the Ethernet link. On request, recomputes every force in FP64, reports the kernel's error, and times the same loop in NEON FP32 |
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

## Connect Ethernet

Run a cable from the PC straight to the board. Nothing needs setting up: with no router on the cable, Windows gives its port a 169.254.x.x address by itself, and the board answers at `169.254.77.180`. This can take a minute after plugging in.

```powershell
ping 169.254.77.180
```

`npm run board` prints which link it found, and uses JTAG when the board does not answer over Ethernet. Set `COSMOS_BOARD` if you build the programs with another address (`NET_IP` in [`net.h`](../hardware/board/sw/net.h)).

The second A72 runs a small driver for the board's own Ethernet controller, with no network library. It answers ARP and ping, and gives the PC the same memory access and commands as JTAG through UDP packets. Snapshots go from DDR4 to the cable without passing through a processor. The PC repeats any request that is not answered, and the board never runs a repeated command twice.

## Measured results

One VMK180, December 2026. Kernel time for one full force calculation at 250 MHz. Times come from the board's 100 MHz system counter, which agreed with the host clock to within 1% over three seconds. Data: [`results.json`](../hardware/board/results.json).

| Bodies | 16 pipelines | 64 pipelines | Interactions, 64 pipelines | One A72 core, NEON FP32 |
|---:|---:|---:|---:|---:|
| 1,024 | 0.320 ms | 0.125 ms | 8.4 G/s | 12.0 ms |
| 2,048 | 1.163 ms | 0.380 ms | 11.1 G/s | |
| 4,096 | 4.422 ms | 1.282 ms | 13.1 G/s | 192.0 ms |
| 8,192 | 17.23 ms | 4.662 ms | 14.4 G/s | 766.8 ms |
| 16,384 | 68.02 ms | 17.71 ms | 15.2 G/s | |

- **Checks:** All 32 checks pass with 16 pipelines. With 64, 30 pass: the two misses are cycle-model predictions, 5.5% and 2.8% low at 512 and 1,024 bodies.
- **Timing:** both complete designs meet 250 MHz. Setup and hold slack are 0.282 and 0.010 ns with 16 pipelines, 0.367 and 0.012 ns with 64.
- **Size, including the AMD base design:** 240 DSP58, 32 block RAM and 16,455 LUT with 16 pipelines (after routing); 960 DSP58, 104 block RAM and 37,917 LUT with 64 (after placement). Both use 8 UltraRAM.
- **Forces:** all seven golden vectors match FP64 within the simulation tolerance; the largest error is 6.5e-7.
- **Audit at 8,192 bodies:** 1.07e-5 RMS relative to each body's own acceleration, the same as software emulation of FP32 accumulation.
- **Orbits:** after 1,000 steps at 1,024 bodies, energy drift is 1.3e-4 and momentum drift 7e-7.
- **Overhead:** integration on the A72 adds under 3% per step from 4,096 bodies up with 16 pipelines, and 3% to 9% with 64.
- **Watchdog:** stops a stalled run after 2.00 s, and the next command works.
- **In the app, 64 pipelines over Ethernet:** about 120 steps per second up to 4,096 bodies, 110 at 8,192 and 37 at 16,384, all at 60 frames per second. Over JTAG, 16,384 bodies update less than twice a second.

The NEON figure is one A72 core running a straightforward vector loop, not a tuned library.

### Ethernet

Measured on the PC with 64 pipelines, median of 100 single steps. Each returns every position and velocity.

| Bodies | Step on the board | Step and full snapshot at the PC |
|---:|---:|---:|
| 1,024 | 0.16 ms | 0.56 ms |
| 4,096 | 1.40 ms | 2.70 ms |
| 8,192 | 4.90 ms | 7.43 ms |
| 16,384 | 18.18 ms | 23.04 ms |

A small request and its answer take 0.09 ms. Bulk reads reach 108 MB/s, close to the limit of gigabit Ethernet. The checks also drop a tenth of all packets on purpose and get bit-identical results, and send malformed packets that must change nothing.

## How it fits together

The host writes a command to a small shared block in DDR4 at `0x40000000`, with its sequence number last. The layout is defined once in [`shared.h`](../hardware/board/sw/shared.h) and mirrored in [`board.js`](../scripts/board.js). This region is uncached on every core, so no cache maintenance is needed between processors. The A72 keeps its working copy of the bodies in cached memory and flushes it around each kernel run.

The page asks for a batch of steps, waits, and eases between the snapshots that come back.

## Limits

- **The board does not compute while it sends.** At 16,384 bodies that costs about 5 ms per snapshot.
- **The Ethernet link has no login or encryption.** Anything on the same cable can control the simulation, so connect the board directly to the PC rather than to a shared network.
- **Only gigabit links are used**, and only the first port has been tested.
- **A watchdog stop needs a reload** if the kernel itself has hung, because the image has no separate kernel reset.
- **Memory contents are not protected** between cores. This is a demonstrator, not a safety design.
