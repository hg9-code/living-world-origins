"""Build the committed OPT.4R highlands visual evidence (WebP contact sheets).

Raw PNG screenshots come from scripts/check-highlands-visual.py (natural4,
seed 73, R 128); they are not committed. Run from the repository root:
  SRC=<capture dir> python3 docs/performance/opt4r/data/make-highland-sheets.py
Every tile is an unmodified screenshot cropped to the 3D canvas (840 x 800
of 1200 x 800; the right-hand panel is HTML) and scaled down. The label
names the view and the state of the entity shown (from metrics.json).
"""
import json
import os
from pathlib import Path
from PIL import Image, ImageDraw

src = Path(os.environ["SRC"])
out = Path("docs/performance/opt4r/visual/highlands")
out.mkdir(parents=True, exist_ok=True)
TILE = (420, 400)
metrics = json.loads((src / "metrics.json").read_text())["views"]


def tile(name):
    p = src / (name + ".png")
    if not p.exists():
        return None
    im = Image.open(p).convert("RGB").crop((0, 0, 840, 800)).resize(TILE, Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, TILE[0], 16), fill=(0, 0, 0))
    m = metrics.get(name, {})
    text = name
    if "entity" in m:
        text += f" · {m['entity']['id']} {m['entity']['state']}"
    if m.get("view", {}).get("standable") is False:
        text += " (cell centre: no standable point)"
    d.text((4, 2), text, fill=(255, 255, 0))
    return im


def sheet(name, names, cols):
    tiles = [t for t in (tile(n) for n in names) if t is not None]
    if not tiles:
        return
    rows = (len(tiles) + cols - 1) // cols
    s = Image.new("RGB", (cols * TILE[0], rows * TILE[1]))
    for i, t in enumerate(tiles):
        s.paste(t, ((i % cols) * TILE[0], (i // cols) * TILE[1]))
    s.save(out / (name + ".webp"), quality=80)
    print(name, len(tiles))


sheet("planet-and-landforms", ["h01-planet", "h02-landforms-A", "h03-landforms-B", "h04-landforms-C"], 4)
sheet("highland-landforms", ["h05-forested-plateau", "h06-grassland-plateau", "h07-mesa", "h08-rocky-highlands",
                             "h09-alpine-meadow", "h10-highland-valley", "h12-trees-on-slopes", "h20-open-world"], 4)
sheet("water", ["h11-mountain-river", "h11b-waterfall", "h11c-river-mouth"], 3)
sheet("wildlife", ["w13-deer", "w14-ibex", "w15-hare", "w16-bird-over-forest", "w17-bird-soaring-mountains",
                   "w18-bird-on-tree", "h19-npc"], 4)
