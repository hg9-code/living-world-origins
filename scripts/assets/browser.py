"""Load every high LOD via GLTFLoader and inspect selected lower LODs in Chromium."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
out = Path(os.environ["SCREENSHOT_DIR"]) if os.getenv("SCREENSHOT_DIR") else None
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1180, "height": 810})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A_ASSET_LIBRARY_DEMO")
    asset = page.locator("#asset")
    status = page.locator("#asset-status")
    status.filter(has_text="· HIGH").wait_for()
    ids = asset.locator("option").evaluate_all("(nodes) => nodes.map(n => n.value)")
    assert len(ids) == 16
    for name in ids:
        asset.select_option(name)
        page.wait_for_function(
            "(id) => document.querySelector('#asset-details dd')?.textContent === id",
            arg=name,
        )
        assert "Lỗi" not in status.inner_text(), status.inner_text()
        if out and name in ("pine-01", "oak-01", "boulder-01", "cliff-01", "log-01"):
            out.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out / (name + ".png")))
    assert page.locator("#clip option").count() == 23
    page.select_option("#clip", "RUN")
    page.check("#rig")
    page.check("#collision")
    page.select_option("#light", "sun")
    page.screenshot(path=str(out / "humanoid-01.png") if out else None)
    for level in ("low", "medium", "high"):
        page.select_option("#lod", level)
        status.filter(has_text="· " + level.upper()).wait_for()
        assert page.locator("#clip").input_value() == "RUN"
    colors = page.evaluate("""() => new Promise(resolve => requestAnimationFrame(() => {
        const gl = document.querySelector('canvas').getContext('webgl2');
        const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);
        const colors=new Set();
        for(let i=0;i<data.length;i+=40)colors.add(data[i]*65536+data[i+1]*256+data[i+2]);
        resolve(colors.size);
    }))""")
    assert colors > 32, colors
    page.set_viewport_size({"width":390,"height":820})
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    print("PASS 16 high GLBs, humanoid three LODs, animation, skeleton, collision, WebGL colors",colors)
    browser.close()
