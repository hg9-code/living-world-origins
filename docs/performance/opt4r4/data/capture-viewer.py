"""Capture the asset viewer for the M1 assets (evidence helper for make-m1-sheets.py).
  python viewer.py <base url> <out dir> <ids,comma,separated> [clip]
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

base, out, ids = sys.argv[1].rstrip("/"), Path(sys.argv[2]), sys.argv[3].split(",")
clip = sys.argv[4] if len(sys.argv) > 4 else ""
out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as r:
    b = r.chromium.launch(args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
    p = b.new_page(viewport={"width": 1200, "height": 800})
    p.goto(base + "/?3D_ASSET_VIEWER")
    p.wait_for_selector("#asset option", state="attached", timeout=120000)
    for i in ids:
        p.select_option("#asset", i)
        p.locator("#asset-status").filter(has_text="HIGH").wait_for(timeout=120000)
        if clip:
            opts = p.eval_on_selector_all("#clip option", "o => o.map(x => x.value)")
            if clip in opts:
                p.select_option("#clip", clip)
        p.wait_for_timeout(2500)
        p.screenshot(path=str(out / (i + ".png")))
        print(i, flush=True)
    b.close()
