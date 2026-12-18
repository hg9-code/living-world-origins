"""Check the staged zoom, free-flight translation and ground camera in Chromium."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

output = Path(os.environ["SCREENSHOT_DIR"]) if os.getenv("SCREENSHOT_DIR") else None
base = os.getenv("PREVIEW_URL", "http://localhost:4173/").rstrip("/")
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 1200, "height": 800})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/?PHASE_12A1R_REALISTIC_PLANET_DEMO&quality=LOW_MOBILE")
    page.locator("#notice").filter(has_text="Tick 0").wait_for()
    page.locator("summary").click()
    metrics = page.locator("#metrics")
    metrics.filter(has_text="6 mảnh").wait_for()
    modes = ["planet", "region", "ground", "free"]
    for mode in modes:
        page.select_option("#camera", mode)
        page.wait_for_timeout(2600)
        if mode in ("ground", "free"):
            page.locator("canvas").click()
            page.wait_for_timeout(500)
            before = metrics.inner_text().split("XYZ ")[1]
            page.keyboard.down("w")
            page.wait_for_timeout(800)
            page.keyboard.up("w")
            page.wait_for_timeout(750)
            after = metrics.inner_text().split("XYZ ")[1]
            assert before != after, (mode, before)
        metrics.filter(has_text="XYZ").wait_for()
        report = metrics.inner_text()
        print(mode, report)
        if mode == "ground":
            assert int(report.split()[0]) > 6, report
        if output:
            output.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(output / (mode + ".png")))
    for name, location in (("forest", "0,5"), ("river", "2,2"), ("coast", "11,0"), ("pass", "-3,-2")):
        page.select_option("#landmark", location)
        page.wait_for_timeout(2000)
        if output:
            page.screenshot(path=str(output / (name + ".png")))
    page.select_option("#camera", "planet")
    metrics.filter(has_text="6 mảnh").wait_for()
    page.click("#run")
    page.locator("#notice").filter(has_text="Tick 2").wait_for()
    page.click("#run")
    assert not errors, errors
    browser.close()
