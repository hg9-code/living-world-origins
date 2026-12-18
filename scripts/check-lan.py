"""Run against trusted HTTPS or localhost. Optionally supply HTTP_LAN_URL as a negative control."""
import os
from playwright.sync_api import sync_playwright

base = os.environ["PREVIEW_URL"].rstrip("/") + "/?ecosystem"
vector = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
probe = """async () => {
    const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc'));
    return [globalThis.isSecureContext, !!globalThis.crypto.subtle,
        Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2,'0')).join('')];
}"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    )
    page = browser.new_page(viewport={"width": 800, "height": 600})
    if os.getenv("HTTP_LAN_URL"):
        page.goto(os.environ["HTTP_LAN_URL"].rstrip("/") + "/?ecosystem")
        page.locator("#error").filter(has_text="HTTPS").wait_for()
        assert not page.evaluate("window.isSecureContext")
        assert not page.workers
        print("PASS insecure LAN stopped before worker creation")
    page.goto(base)
    page.locator("body.ecosystem #compute").wait_for(state="attached")
    assert page.evaluate(probe) == [True, True, vector]
    roles = set()
    for worker in page.workers:
        name = worker.evaluate("self.name")
        if name in ("inference", "simulation"):
            assert worker.evaluate(probe) == [True, True, vector]
            roles.add(name)
    assert roles == {"inference", "simulation"}, roles
    # Sample the drawing buffer on the next animation frame after Three.js draws.
    colors = page.evaluate("""() => new Promise(resolve => {
        const gl = document.querySelector('canvas').getContext('webgl2');
        function sample() {
            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
            const data = new Uint8Array(w*h*4);
            gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
            const colors = new Set();
            for(let i=0;i<data.length;i+=256)
                colors.add(data[i]*65536 + data[i+1]*256 + data[i+2]);
            resolve(colors.size);
        }
        requestAnimationFrame(()=>requestAnimationFrame(sample));
    })""")
    assert colors > 32, colors
    print("PASS", base, "secure context, SHA-256, simulation + inference, WebGL2 colors", colors)
    browser.close()
