"""Encode build/frames/*.png as the README GIF. Needs Pillow.  SPDX-License-Identifier: Apache-2.0"""
import pathlib
from PIL import Image

root = pathlib.Path(__file__).parents[1]
frames = [Image.open(p).convert("RGB").resize((720, 360), Image.LANCZOS) for p in sorted((root / "build/frames").glob("*.png"))]
# Weight the palette by colour range, not area, so small bright cores keep their hue.
seen = {}
for f in frames[::5]:
    for count, (r, g, b) in f.getcolors(1 << 20):
        key = (r >> 3, g >> 3, b >> 3)
        seen[key] = max(seen.get(key, (0, None)), (count, (r, g, b)))
colours = [c for n, c in seen.values() if n > 1]
sheet = Image.new("RGB", (len(colours), 1))
sheet.putdata(colours)
palette = sheet.quantize(255, method=Image.Quantize.MEDIANCUT)
out = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
path = root / "assets/collision.gif"
out[0].save(path, save_all=True, append_images=out[1:], duration=[60] * (len(out) - 1) + [900], loop=0, optimize=True)
print(path, round(path.stat().st_size / 1e6, 1), "MB")
