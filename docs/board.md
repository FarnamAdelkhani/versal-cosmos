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

## How it fits together

The host writes a command to a small shared block in DDR4 at `0x40000000`, with its sequence number last. The layout is defined once in [`shared.h`](../hardware/board/sw/shared.h) and mirrored in [`board.js`](../scripts/board.js). This region is uncached on every core, so no cache maintenance is needed between processors. The A72 keeps its working copy of the bodies in cached memory and flushes it around each kernel run.

The page asks for a batch of steps, waits, and eases between the snapshots that come back. JTAG is slow, so the display shows far fewer updates than the board computes.

## Limits

- **JTAG is the bottleneck.** Moving 16,384 bodies' positions takes about a third of a second.
- **A watchdog stop needs a reload** if the kernel itself has hung, because the image has no separate kernel reset.
- **Memory contents are not protected** between cores. This is a demonstrator, not a safety design.
