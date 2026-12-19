"""Scan OPT.3 evidence screenshots for pure-black pixels in the 3D canvas.

Pure black (0, 0, 0) is not produced by the lit terrain, water, sky or the
space background (6, 22, 31); it appears where shading turns NaN (a zero
normal) and is how the cube-corner normal defect was found. Run from the
repository root:
  python3 docs/performance/opt3/data/scan-black.py docs/performance/opt3/after docs/performance/opt3/before
Prints, per directory, the screenshots with any pure-black canvas pixel.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

CANVAS_W = 840  # the 3D canvas; the right-hand panel is HTML

for root in sys.argv[1:]:
    files = sorted(Path(root).rglob("*.png"))
    flagged = []
    for f in files:
        a = np.asarray(Image.open(f).convert("RGB"))[:, :CANVAS_W]
        n = int((a.sum(axis=2) == 0).sum())
        if n:
            flagged.append((str(f), n))
    print(f"{root}: {len(files)} screenshots, {len(flagged)} with pure-black canvas pixels")
    for name, n in flagged:
        print(f"  {name}: {n}")
