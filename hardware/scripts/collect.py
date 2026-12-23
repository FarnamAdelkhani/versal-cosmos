"""Collect HLS, co-simulation and implementation results into hardware/results.json.

Only numbers found in tool reports are written.  SPDX-License-Identifier: Apache-2.0
"""
import json
import pathlib
import re
import xml.etree.ElementTree as ET

root = pathlib.Path(__file__).parents[2]
hls = root / "build/hls"
out = {"part": "xcvm1802-vsva2197-2MP-e-S", "tool": "Vitis/Vivado 2026.2", "synthesis_estimates": [], "cosimulation": [], "implementation_out_of_context": []}
for proj in sorted(hls.glob("pe*_x*_*"), key=lambda p: [int(v) for v in re.findall(r"\d+", p.name)]):
    pe, exact, mhz = map(int, re.match(r"pe(\d+)_x(\d)_(\d+)", proj.name).groups())
    key = {"pe": pe, "inverse_cube": "sqrt+divide" if exact else "table", "target_mhz": mhz}
    syn = proj / "s1/syn/report/csynth.xml"
    if syn.exists() and re.fullmatch(r"pe\d+_x\d_\d+", proj.name):
        x = ET.parse(syn).getroot()
        area = {c.tag: int(c.text) for c in x.find("AreaEstimates/Resources")}
        out["synthesis_estimates"].append({**key, "estimated_mhz": round(1000 / float(x.findtext(".//EstimatedClockPeriod")), 1), **area})
    sim = proj / "s1/sim/report/cosmos_force_cosim.rpt"
    if sim.exists():
        row = next(r for r in sim.read_text().splitlines() if "Verilog" in r)
        c = [v.strip() for v in row.strip("|").split("|")]
        out["cosimulation"].append({**key, "status": c[1], "max_latency_cycles": int(c[4]), "workload": "131 bodies"})
    rep = proj / "s1/impl/verilog/report"
    timing, util = rep / "cosmos_force_timing_routed.rpt", rep / "cosmos_force_utilization_routed.rpt"
    if timing.exists() and util.exists():
        rows = timing.read_text().split("Design Timing Summary")[1].splitlines()
        wns, _, _, _, whs = [float(v) for v in next(r for r in rows if re.match(r"\s+-?\d+\.\d+", r)).split()[:5]]
        used = lambda name: int(float(re.search(rf"^\| {name}\s*\|\s*([\d.]+)", util.read_text(), re.M)[1]) * (2 if "RAM Tile" in name else 1))
        out["implementation_out_of_context"].append({**key, "setup_slack_ns": wns, "hold_slack_ns": whs, "timing_met": wns >= 0 and whs >= 0,
            "DSP": used("DSP Slices"), "LUT": used("CLB LUTs"), "FF": used("CLB Registers"), "BRAM_18K": used("Block RAM Tile"), "URAM": used("URAM")})
(root / "hardware/results.json").write_text(json.dumps(out, indent=2) + "\n", newline="\n")
print(json.dumps(out, indent=1))
