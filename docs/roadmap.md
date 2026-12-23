# Roadmap

The kernel, all four Arm cores and a JTAG link to the app run on the VMK180. In priority order:

1. **64 pipelines on the board.** The kernel alone meets 250 MHz at this size. The full design still has to be built, loaded and measured.
2. **A faster link.** Ethernet in place of JTAG, so the display can follow every step at full body counts.
3. **Block summation in the kernel.** Cuts force error about eightfold at 16,384 bodies.
4. **Trace the extra 9.6 clocks per body**, which matter more as pipelines are added.
5. **Kernel reset**, so the watchdog can recover a kernel that has truly hung without reloading the board.
6. **Beyond direct summation.** Offload tree-walk interaction lists to the same pipelines for larger systems.
7. **Power measurement** using the board's telemetry, for a fair energy comparison with the GPU.
