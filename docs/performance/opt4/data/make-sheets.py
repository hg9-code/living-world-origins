"""Build the committed OPT.4 visual evidence (WebP contact sheets).

Raw PNG screenshots come from scripts/check-terrain-visual.py (OPT4=1) and
scripts/check-lod-transitions.py; they are not committed. Run from the
repository root with SRC pointing at the capture directory:
  SRC=<captures> python3 docs/performance/opt4/data/make-sheets.py
Every tile is an unmodified screenshot cropped to the 3D canvas (840 x 800
of 1200 x 800; the right-hand panel is HTML) and scaled down.
"""
import os
from pathlib import Path
from PIL import Image, ImageDraw

src = Path(os.environ["SRC"])
out = Path("docs/performance/opt4/visual")
out.mkdir(parents=True, exist_ok=True)
TILE = (420, 400)


def tile(path, label):
    p = src / path
    if not p.exists():
        return None
    im = Image.open(p).convert("RGB").crop((0, 0, 840, 800)).resize(TILE, Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, TILE[0], 16), fill=(0, 0, 0))
    d.text((4, 2), label, fill=(255, 255, 0))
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


views = ["01-planet", "02-planet-face-E", "03-continent", "04-low-orbit-coast",
         "05-coastline", "06-mountain-pass", "07-river-bank", "08-river-bridge",
         "09-forest-rocks", "10-ridge-scree", "11-npc-scale", "14-face-edge",
         "15-seam-closeup", "15b-seam-closeup-far", "16-revisit"]
for d, label in [("vis-n2-128", "natural2 R128"), ("vis-n2-512", "natural2 R512")]:
    sheet(d.replace("vis-", "natural2-").replace("n2-", ""),
          [tile(f"{d}/{v}.png", f"{label} {v}") for v in views], 4)
sheet("descent-ascent-natural2-r128",
      [tile(f"vis-n2-128/{v}.png", v) for v in
       [f"12-descent-{i}" for i in range(6)] + [f"13-ascent-{i}" for i in range(4)]], 5)
# Material seams: OPT.3 (left) vs OPT.4 (right), same build settings, natural R32.
pairs = []
for v in ["09-forest-rocks", "11-npc-scale", "15-seam-closeup", "15b-seam-closeup-far", "06-mountain-pass", "05-coastline"]:
    pairs += [tile(f"vis-opt3-nat-32/{v}.png", "OPT.3 " + v), tile(f"vis-nat-32/{v}.png", "OPT.4 " + v)]
sheet("materials-opt3-vs-opt4-natural-r32", pairs, 4)
lod = sorted((src / "lod-n2-128").glob("*.png"))
sheet("lod-transitions-natural2-r128", [tile(p.relative_to(src), p.stem) for p in lod[:: max(1, len(lod) // 20)]], 5)
