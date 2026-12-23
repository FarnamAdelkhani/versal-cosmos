# Roadmap

The kernel, all four Arm cores and a JTAG link to the app run on the VMK180. In priority order:

1. **A faster link.** Ethernet in place of JTAG, so the display can follow every step at full body counts.
2. **Block summation in the kernel.** Cuts force error about eightfold at 16,384 bodies.
3. **Trace the extra 10 clocks per body**, which matter more as pipelines are added.
4. **Kernel reset**, so the watchdog can recover a kernel that has truly hung without reloading the board.
5. **Beyond direct summation.** Offload tree-walk interaction lists to the same pipelines for larger systems.
6. **Power measurement** using the board's telemetry, for a fair energy comparison with the GPU.
