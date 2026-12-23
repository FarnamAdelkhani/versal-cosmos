"""Analytical cycle model for the HLS kernel and feasibility of the 60 Hz targets.

Checked against RTL co-simulation. Everything printed here is a projection.
SPDX-License-Identifier: Apache-2.0
"""
import json
import math
import pathlib

LANES = 8
COMPUTE_DEPTH = 26  # SOURCES_LANES pipeline depth reported by HLS
DRAIN_DEPTH = 17


def cycles(n, pe):
    tile = pe * LANES
    tiles = math.ceil(n / tile)
    return n + tiles * (tile + n * LANES + COMPUTE_DEPTH) + 2 * n + tiles * DRAIN_DEPTH


def rate(n, pe, mhz):
    return mhz * 1e6 / cycles(n, pe)


if __name__ == "__main__":
    root = pathlib.Path(__file__).parents[1]
    for c in json.loads((root / "hardware/results.json").read_text())["cosimulation"]:
        m = cycles(131, c["pe"])
        print(f"Co-simulation check, {c['pe']} PE, 131 bodies: model {m}, RTL {c['max_latency_cycles']} cycles ({m / c['max_latency_cycles'] - 1:+.1%})\n")
    pes = (4, 8, 16, 32, 64)
    for mhz in (200, 250):
        print(f"Projected updates per second at {mhz} MHz (one force evaluation per update)\n")
        print("| Bodies | Needed for 60 Hz | " + " | ".join(f"{p} PE" for p in pes) + " |\n|---:|---:|" + "---:|" * len(pes))
        for n in (1024, 4096, 8192, 16384, 32768):
            print(f"| {n:,} | {60 * n * n / 1e9:.2f} G/s | " + " | ".join(f"{rate(n, p, mhz):,.0f}" for p in pes) + " |")
        print()
    for p in pes:
        lo = max(k * p * LANES for k in range(1, 20000) if rate(k * p * LANES, p, 250) >= 60)
        print(f"{p:3d} PE at 250 MHz sustains 60 Hz up to {lo:,} bodies")
    n = 16384
    print(f"\nExternal memory at {n:,} bodies and 60 Hz: {32 * n * 60 / 1e6:.0f} MB/s (each body is read once and written once)")
