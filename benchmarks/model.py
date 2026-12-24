"""Analytical cycle model for the HLS kernel and what it implies for frame rates.

Checked against RTL co-simulation; hardware/board/validate.js checks it on the board. Everything printed here is
a projection.  SPDX-License-Identifier: Apache-2.0
"""
import json
import math
import pathlib

LANES = 8
BLOCK = 256   # sources per partial sum
SETTLE = 128  # clocks before a finished block may be folded into the totals
START = 120   # memory latency and control, once per call
TILE = 137    # pipeline depths, write latency and control, once per tile
DDR = 1       # extra clocks per body on the board, where kernels share DDR4; fitted to one VMK180 run with 256 pipelines


def cycles(n, pe, kernels=1, board=False):
    tile = pe // kernels * LANES
    passes = math.ceil(math.ceil(n / tile) / kernels)
    last = (n - 1) // BLOCK * BLOCK
    sources = max(n, last + math.ceil((SETTLE + tile) / LANES)) if last else n
    return START + n * (1 + DDR * board) + passes * (2 * tile + LANES * sources + TILE)


def rate(n, pe, mhz, kernels=1):
    return mhz * 1e6 / cycles(n, pe, kernels, board=True)


if __name__ == "__main__":
    root = pathlib.Path(__file__).parents[1]
    for c in json.loads((root / "hardware/results.json").read_text())["cosimulation"]:
        n = int(c["workload"].split()[0])
        m = cycles(n, c["pe"])
        print(f"Co-simulation check, {c['pe']} PE, {n} bodies: model {m}, RTL {c['max_latency_cycles']} cycles ({m / c['max_latency_cycles'] - 1:+.1%})")
    designs = ((16, 250, 1), (64, 250, 1), (256, 300, 4))
    print("\nProjected force passes per second\n\n| Bodies | Needed for 60 Hz | " + " | ".join(f"{p} PE, {f} MHz" for p, f, _ in designs) + " |\n|---:|---:|" + "---:|" * len(designs))
    for n in (1024, 4096, 8192, 16384, 32768, 65536):
        print(f"| {n:,} | {60 * n * n / 1e9:.2f} G/s | " + " | ".join(f"{rate(n, p, f, k):,.0f}" for p, f, k in designs) + " |")
