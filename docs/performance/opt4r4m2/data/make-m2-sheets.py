"""Contact sheets of the M2 evidence views (viewport only, labelled).
   python docs/performance/opt4r4m2/data/make-m2-sheets.py m2-evidence docs/performance/opt4r4m2/visual"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

src, out = Path(sys.argv[1]), Path(sys.argv[2])
sheets = {
    "vessels": ["v01-raft-npcs", "v02-boat-animals", "v03-sailboat-npcs-goods"],
    "cargo": ["v04-loading", "v05-unloading", "v06-maximum-capacity", "v07-rejected-overload"],
    "voyages": ["v08-river-crossing", "v09-coastal-voyage", "v10-ocean-crossing", "v11-arrival"],
    "authority": ["v12-cross-region", "v13-restore-mid-voyage"],
}
W, H = 640, 427
for name, views in sheets.items():
    cols = 2
    rows = (len(views) + 1) // 2
    sheet = Image.new("RGB", (cols * W, rows * (H + 24)), (16, 24, 28))
    d = ImageDraw.Draw(sheet)
    for i, v in enumerate(views):
        im = Image.open(src / (v + ".png")).convert("RGB").crop((0, 0, 840, 560)).resize((W, H))
        x, y = (i % cols) * W, (i // cols) * (H + 24)
        sheet.paste(im, (x, y + 24))
        d.text((x + 8, y + 6), v, fill=(240, 230, 200))
    sheet.save(out / (name + ".webp"), quality=82)
    print(name, (out / (name + ".webp")).stat().st_size)
