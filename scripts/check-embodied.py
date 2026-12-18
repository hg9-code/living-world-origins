"""Chromium smoke test for the embodied planet route."""
import os
from playwright.sync_api import sync_playwright

base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1000, "height": 720})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1_PLANET_DEMO&quality=LOW")
    page.locator("#notice").filter(has_text="Tick 0").wait_for()
    assert page.evaluate("isSecureContext && !!crypto.subtle")
    colors = page.evaluate("""() => new Promise(resolve => {
        requestAnimationFrame(() => { requestAnimationFrame(() => {
            const gl = document.querySelector('canvas').getContext('webgl2');
            const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
            gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
            const colors = new Set();
            for (let i=0;i<data.length;i+=40) colors.add(data[i]*65536+data[i+1]*256+data[i+2]);
            resolve(colors.size);
        }); });
    })""")
    assert colors > 32, colors
    for mode in ("region", "follow", "first", "free", "planet"):
        page.select_option("#camera", mode)
        page.wait_for_timeout(200)
    page.select_option("#actor", "Fern-E")
    page.select_option("#actor", "Nova")
    page.click("#run")
    page.wait_for_function("parseFloat(document.querySelector('#state').textContent.split('\u005cn')[1]) > 0")
    page.click("#run")
    page.wait_for_timeout(500)
    tick = page.inner_text("#notice")
    page.wait_for_timeout(500)
    assert page.inner_text("#notice") == tick
    assert not errors, errors
    print("PASS 3D colors", colors, ", five cameras, NPC movement, pause", tick)
    browser.close()
