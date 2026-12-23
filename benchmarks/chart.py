"""Draw assets/performance.svg from results.json and the FPGA cycle model.  SPDX-License-Identifier: Apache-2.0"""
import json
import math
import pathlib
from model import rate

root = pathlib.Path(__file__).parents[1]
data = json.loads((root / "benchmarks/results.json").read_text())["results"]
board = json.loads((root / "hardware/board/results.json").read_text())
best = max(board.values(), key=lambda b: b["pe"])      # largest image that has run on the board
measured = [(r["bodies"], 1000 / r["kernel_ms"]) for r in best["kernel"] if r["bodies"] >= 1024]
# The projection adds the 9.57 clocks per body measured on the board to the ideal model.
projected = best["pe"] < 64
get = lambda b: [(r["n"], 1000 / r["ms_per_force_eval"]) for r in data if r["backend"] == b]
W, H, L, R, T, B = 1000, 520, 78, 215, 84, 62
X0, X1, Y0, Y1 = 1024, 131072, 1, 20000
px = lambda n: L + (W - L - R) * math.log(n / X0) / math.log(X1 / X0)
py = lambda v: H - B - (H - T - B) * math.log(v / Y0) / math.log(Y1 / Y0)
s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" role="img" aria-labelledby="t d" font-family="Segoe UI, Helvetica, Arial, sans-serif">',
     '<title id="t">Force evaluations per second against body count</title>',
     '<desc id="d">GPU and CPU lines are measured on a desktop. The VMK180 line is measured on the board.' + (' The dashed line is a cycle-model projection for 64 pipelines at 250 MHz.' if projected else '') + '</desc>',
     f'<rect width="{W}" height="{H}" rx="6" fill="#0b101c"/>',
     '<text x="28" y="36" fill="#efefef" font-size="19">Force evaluations per second, by number of bodies</text>',
     '<text x="28" y="59" fill="#9c9c9c" font-size="13.5">Solid lines are measured: i9-12900K, RTX 4080 SUPER and VMK180 at 250 MHz.' + (' The dashed line is a projection.' if projected else '') + '</text>']
for v in (1, 10, 100, 1000, 10000):
    s.append(f'<path d="M{L} {py(v):.1f}H{W - R}" stroke="#252b39"/><text x="{L - 10}" y="{py(v) + 4:.1f}" fill="#9c9c9c" font-size="12.5" text-anchor="end">{v:,}</text>')
for n in (1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072):
    s.append(f'<text x="{px(n):.1f}" y="{H - B + 22}" fill="#9c9c9c" font-size="12.5" text-anchor="middle">{n:,}</text>')
s.append(f'<text x="{(L + W - R) / 2}" y="{H - 14}" fill="#9c9c9c" font-size="12.5" text-anchor="middle">Bodies (log scale on both axes)</text>')
s.append(f'<path d="M{L} {py(60):.1f}H{W - R}" stroke="#9c9c9c"/><text x="{W - R + 12}" y="{py(60) + 4:.1f}" fill="#9c9c9c" font-size="12.5">60 per second</text>')
series = [("GPU, exact", "#338ced", get("webgpu-exact-fp32"), "", (12, 14)),
          (f"VMK180, {best['pe']} pipelines", "#e76624", measured, "", (12, 22)),
          *([("VMK180, 64 pipelines (projected)", "#e76624", [(n, 1 / (1 / rate(n, 64, 250) + 9.57 * n / 250e6)) for n in (1024, 2048, 4096, 8192, 16384)], "7 5", (12, 22))] if projected else []),
          ("CPU, Barnes-Hut (approximate)", "#00a888", get("cpu-barnes-hut-0.6"), "", (12, 5)),
          ("CPU, exact", "#d28e05", get("cpu-exact-fp64"), "", (-14, 18))]
for name, colour, pts, dash, (dx, dy) in series:
    path = "M" + "L".join(f"{px(n):.1f} {py(v):.1f}" for n, v in pts)
    s.append(f'<path d="{path}" fill="none" stroke="{colour}" stroke-width="2" stroke-linejoin="round"' + (f' stroke-dasharray="{dash}"' if dash else "") + "/>")
    s += [f'<circle cx="{px(n):.1f}" cy="{py(v):.1f}" r="4" fill="{colour}" stroke="#0b101c" stroke-width="2"/>' for n, v in pts]
    n, v = pts[-1]
    s.append(f'<text x="{px(n) + dx:.1f}" y="{py(v) + dy:.1f}" fill="#efefef" font-size="13.5"' + (' text-anchor="end"' if dx < 0 else "") + f">{name}</text>")
s.append("</svg>")
(root / "assets/performance.svg").write_text("\n".join(s) + "\n", newline="\n", encoding="utf8")
