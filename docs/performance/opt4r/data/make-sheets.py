"""Build the committed OPT.4R visual evidence (WebP contact sheets).

Raw PNG screenshots come from scripts/check-continents-visual.py (natural3,
seed 73, R 128); they are not committed. Run from the repository root:
  SRC=<capture dir> python3 docs/performance/opt4r/data/make-sheets.py
Every tile is an unmodified screenshot cropped to the 3D canvas (840 x 800
of 1200 x 800; the right-hand panel is HTML) and scaled down.
"""
import json
import os
from pathlib import Path
from PIL import Image, ImageDraw

src = Path(os.environ["SRC"])
out = Path("docs/performance/opt4r/visual")
out.mkdir(parents=True, exist_ok=True)
TILE = (420, 400)
info = json.loads((src / "continents.json").read_text())
standable = {f"g-{v['continent'][-1]}-{v['name']}": v["standable"] for v in info["views"]}


def tile(name, label=None):
    p = src / (name + ".png")
    if not p.exists():
        return None
    im = Image.open(p).convert("RGB").crop((0, 0, 840, 800)).resize(TILE, Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, TILE[0], 16), fill=(0, 0, 0))
    text = label or name
    if standable.get(name) is False:
        text += " (no standable point: cell centre)"
    d.text((4, 2), text, fill=(255, 255, 0))
    return im


def sheet(name, tiles, cols):
    tiles = [t for t in tiles if t is not None]
    if not tiles:
        return
    rows = (len(tiles) + cols - 1) // cols
    s = Image.new("RGB", (cols * TILE[0], rows * TILE[1]))
    for i, t in enumerate(tiles):
        s.paste(t, ((i % cols) * TILE[0], (i // cols) * TILE[1]))
    s.save(out / (name + ".webp"), quality=80)
    print(name, len(tiles))


sheet("planet-and-continents", [tile(n) for n in ["c01-planet", "c02-orbit-A", "c03-orbit-B", "c04-orbit-C"]], 4)
sheet("overlays", [tile(n) for n in ["c05-boundary-A", "c06-boundary-B", "c07-boundary-C", "c08-species", "c09-spawn"]], 5)
features = ["landscape", "mountains", "river", "waterfall", "coastal-plain", "forest", "grassland"]
for c in "ABC":
    sheet(f"ground-continent-{c}", [tile(f"g-{c}-{f}") for f in features], 4)
