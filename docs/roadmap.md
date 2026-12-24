# Roadmap

256 pipelines, all four Arm cores and an Ethernet link to the app run on the VMK180, and the chip is close to full. In priority order:

1. **Kernel reset**, so the watchdog can recover a kernel that has truly hung without reloading the board.
2. **Beyond direct summation.** Offload tree-walk interaction lists to the same pipelines for larger systems.
3. **Power measurement** using the board's telemetry, for a fair energy comparison with the GPU.
4. **A faster link.** From 32,768 bodies a snapshot takes about 10 ms on gigabit Ethernet. The board has faster ports that are unused.
