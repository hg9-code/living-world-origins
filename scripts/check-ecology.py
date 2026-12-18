"""Production preview smoke for local ecology, including a reload."""
import os
from playwright.sync_api import sync_playwright

with sync_playwright() as runtime:
    browser = runtime.chromium.launch()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(os.getenv("PREVIEW_URL", "http://localhost:4173/") + "?PHASE_11_ECOSYSTEM_DEMO")
    def wait(selector, text):
        page.locator(selector).filter(has_text=text).wait_for(timeout=7000)
    wait("#time", "Tick 0")
    page.click("#trial")
    wait("#time", "Tick 60")
    print(page.inner_text("#stats"))
    page.click("#save")
    wait("#message", "Đã lưu")
    page.reload()
    page.click("#restore")
    wait("#time", "Tick 60")
    page.select_option("select", "Fern-E")
    page.locator("canvas").click(position={"x": 180, "y": 260})
    wait("#details", "REPLAN_REQUIRED")
    page.click("#step")
    wait("#time", "Tick 61")
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    assert not errors, errors
    print("PASS reload, navigation and narrow layout")
    browser.close()
