"""Build the committed OPT.3 visual evidence (WebP contact sheets).

Raw PNG screenshots come from scripts/check-terrain-visual.py and
scripts/check-lod-transitions.py (see the report's Reproduction section)
and are not committed. Run from the repository root after the captures:
  python3 docs/performance/opt3/data/make-sheets.py
Every tile is an unmodified screenshot, cropped to the 3D canvas
(840 x 800 of 1200 x 800; the right-hand panel is HTML) and scaled down.
"""
from pathlib import Path

from PIL import Image, ImageDraw

root = Path("docs/performance/opt3")
out = root / "visual"
out.mkdir(parents=True, exist_ok=True)
TILE = (420, 400)


def tile(path, label):
    im = Image.open(path).convert("RGB").crop((0, 0, 840, 800)).resize(TILE, Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, TILE[0], 16), fill=(0, 0, 0))
    d.text((4, 2), label, fill=(255, 255, 0))
    return im


def sheet(name, tiles, cols):
    tiles = [t for t in tiles if t is not None]
    if not tiles:
        return
    rows = (len(tiles) + cols - 1) // cols
    s = Image.new("RGB", (cols * TILE[0], rows * TILE[1]), "white")
    for i, t in enumerate(tiles):
        s.paste(t, ((i % cols) * TILE[0], (i // cols) * TILE[1]))
    s.save(out / (name + ".webp"), quality=82, method=6)
    print(out / (name + ".webp"), len(tiles), "tiles")


def maybe(path, label):
    return tile(path, label) if Path(path).exists() else None


# Before/after pairs of the repeatable views (natural R32, DESKTOP_HIGH).
views = ["01-planet", "03-continent", "04-low-orbit-coast", "05-coastline", "06-mountain-pass",
         "07-river-bank", "08-river-bridge", "09-forest-rocks", "10-ridge-scree", "11-npc-scale",
         "12-descent-2", "12-descent-4", "13-ascent-1"]
for half, chunk in (("a", views[:7]), ("b", views[7:])):
    tiles = []
    for v in chunk:
        tiles.append(maybe(root / f"before/visual-r32/{v}.png", f"OPT.2R {v}"))
        tiles.append(maybe(root / f"after/visual-r32/{v}.png", f"OPT.3 {v}"))
    sheet(f"views-before-after-{half}", tiles, 4)

# The ten OPT.3 scenarios, per radius (after), and the same for OPT.2R.
frames = ["s01-planet-settled", "s02-descent-0", "s02-descent-2", "s02-descent-4", "s03-continent-settled",
          "s04-mountain-flight-1", "s04-mountain-settled", "s05-forest-flight-2", "s05-forest-settled",
          "s06-walk-2", "s06-ground-walk-settled", "s07-npc-1", "s07-npc-3", "s08-rapid-1",
          "s08-rapid-zoom-settled", "s09-cross-1", "s09-cross-3", "s09-face-crossing-settled",
          "s10-refine-jitter-settled"]
for side, radii in (("after", (32, 128, 512)), ("before", (32, 512))):
    for r in radii:
        d = root / f"{side}/lod-r{r}"
        label = "OPT.3" if side == "after" else "OPT.2R"
        sheet(f"scenarios-{side}-r{r}", [maybe(d / f"{f}.png", f"{label} R{r} {f}") for f in frames], 5)
