# Roadmap

In priority order:

1. **Run the kernel on a VMK180.** Build a Vivado design with the processing system, NoC, DDR4 and one kernel. Drive it from a bare-metal A72 program that loads the golden vectors, checks the results and reports cycle counts. This replaces projections with measurements.
2. **Block summation in the kernel.** Cuts force error about eightfold at 16,384 bodies.
3. **Host link.** Stream bodies over Ethernet so the browser can use the board as a backend. The app already lists it as unavailable.
4. **Integrate on the device.** Keep positions and velocities in the fabric and send only frames to the host.
5. **Full-chip timing** with the kernel placed beside the NoC and memory controllers, and larger pipeline counts.
6. **Beyond direct summation.** Offload tree-walk interaction lists to the same pipelines for larger systems.
7. **Power measurement** using the board's telemetry, for a fair energy comparison with the GPU.
