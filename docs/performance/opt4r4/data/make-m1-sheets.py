"""Build the committed M1 visual evidence (WebP contact sheets).

Raw PNG screenshots come from scripts/check-m1-visual.py (natural5, seed 73,
R 128, SwiftShader); they are not committed. Run from the repository root:
  SRC=<capture dir> [VIEWER=<asset viewer dir>] python3 docs/performance/opt4r4/data/make-m1-sheets.py
VIEWER holds ?3D_ASSET_VIEWER screenshots (1200 x 800, high LOD, studio
light) named <asset id>.png; their tiles are cropped to the viewer canvas.
Every tile is an unmodified screenshot cropped to the 3D canvas (840 x 800
of 1200 x 800; the right-hand panel is HTML) and scaled down. The label
names the view, the subject and the authoritative habitat at the subject
(from metrics.json); nothing is drawn into the scene.
"""
import json
import os
from pathlib import Path
from PIL import Image, ImageDraw

src = Path(os.environ["SRC"])
out = Path("docs/performance/opt4r4/visual")
out.mkdir(parents=True, exist_ok=True)
TILE = (420, 400)
metrics = json.loads((src / "metrics.json").read_text())["views"]


def label(name, m):
    text = name
    if "entity" in m:
        text += f" · {m['entity']['id']} {m['entity']['state']}"
    for key in ("npc", "deer"):
        if key in m:
            text += f" · {m[key]}"
    h = m.get("habitat") or m.get("entityHabitat")
    if h:
        text += f" · {h.get('biome')}/{h.get('landform')}"
    if "gapM" in m:
        text += f" · {m['gapM']:.0f} m apart"
    return text


def tile(name):
    p = src / (name + ".png")
    if not p.exists():
        return None
    im = Image.open(p).convert("RGB").crop((0, 0, 840, 800)).resize(TILE, Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, TILE[0], 16), fill=(0, 0, 0))
    d.text((4, 2), label(name, metrics.get(name, {}))[:70], fill=(255, 255, 0))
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


sheet("populations", ["m01-population-A", "m02-population-B", "m03-population-C", "m04-npc-on-plateau"], 4)
sheet("plateau-and-alpine", ["m05-b-grassland-plateau", "m06-alpine-flowers-shrubs"], 2)
sheet("wildlife", ["m07-deer", "m08-ibex-on-slope", "m09-hare-on-grassland", "m10-birds-over-mountains",
                   "m11-bird-landing-on-tree", "m12-npc-and-wildlife"], 3)


viewer = os.getenv("VIEWER")
if viewer:
    ids = ["flower-01", "flower-02", "alpine-shrub-01", "cushion-01", "tussock-01",
           "hare-01", "deer-01", "ibex-01", "bird-01"]
    tiles = []
    for i in ids:
        p = Path(viewer) / (i + ".png")
        if p.exists():
            im = Image.open(p).convert("RGB").crop((40, 150, 822, 800)).resize((390, 324), Image.LANCZOS)
            d = ImageDraw.Draw(im)
            d.rectangle((0, 0, 390, 16), fill=(0, 0, 0))
            d.text((4, 2), i + " · high LOD · asset viewer", fill=(255, 255, 0))
            tiles.append(im)
    s = Image.new("RGB", (5 * 390, 2 * 324))
    for k, t in enumerate(tiles):
        s.paste(t, ((k % 5) * 390, (k // 5) * 324))
    s.save(out / "assets.webp", quality=80)
    print("assets", len(tiles))
