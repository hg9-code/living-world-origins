"""Optional Chromium smoke check against the production preview."""
import os
import re
from playwright.sync_api import sync_playwright

url = os.getenv("PREVIEW_URL", "http://localhost:4173/")
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv("CHROMIUM"),
        args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    page = browser.new_page(viewport={"width": 800, "height": 720})
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    panel = page.locator("#compute")
    stats = panel.locator("#stats")

    def open_panel():
        page.goto(url + "?ecosystem", wait_until="networkidle")
        page.locator("#pause").click()
        panel.locator("summary").click()
        page.wait_for_timeout(2500)

    def click(label, expected):
        panel.get_by_role("button", name=label, exact=True).click()
        panel.get_by_text(expected, exact=False).first.wait_for()
        page.wait_for_timeout(200)

    def episode():
        return int(re.search(r"Episode (\d+)", stats.inner_text())[1])

    open_panel()
    click("Start", re.compile("Episode [1-9]"))
    click("Pause", "Training paused")
    first = episode()
    click("Save", "Saved locally")
    click("Stop", "Training stopped")
    page.goto("about:blank")
    open_panel()
    click("Load", f"Restored {first}")
    assert episode() == first
    click("Resume", "Training running")
    page.wait_for_timeout(800)
    click("Pause", "Training paused")
    second = episode()
    assert second > first
    click("Save", "Saved locally")
    click("Evaluate", "Rejected on validation")
    click("Stop", "Training stopped")
    # A timed autosave may have rotated the previous slot since the first manual save.
    previous = page.evaluate("""() => new Promise((resolve,reject) => {
        const db = indexedDB.open('origins-local-v1')
        db.onsuccess = () => {
            const tx = db.result.transaction('versions','readwrite')
            const store = tx.objectStore('versions')
            const previous = store.get('candidate-previous')
            const item = store.get('candidate')
            item.onsuccess = () => store.put({...item.result, checksum:'broken'},'candidate')
            tx.oncomplete = () => { db.result.close(); resolve(JSON.parse(previous.result.checkpoint).model.episode) }
            tx.onabort = () => reject(tx.error)
        }
    })""")
    assert first <= previous < second, (first,previous,second)
    click("Load", f"Restored {previous}")
    assert episode() == previous and not errors, errors
    print(browser.version, "restored", first, "resumed", second, "fallback", episode())
    browser.close()
