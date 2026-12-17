"""Real, independent browser contexts with manual, non-trickle signaling."""
import json
import os
import time
from playwright.sync_api import sync_playwright

url = os.getenv("PREVIEW_URL", "http://localhost:4173/") + "?peers"
errors = []

def click(p, name):
    p.get_by_role("button", name=name, exact=True).click()

def wait(p, text, selector="#log"):
    p.locator(selector).filter(has_text=text).wait_for(timeout=40000)

def pair(a, b):
    start = time.perf_counter()
    click(a, "Create offer")
    a.wait_for_function("() => document.querySelector('#outgoing').value.includes('offer')")
    offer = a.locator("#outgoing").input_value()
    assert "candidate:" in offer
    wait(a, "Time to paste", "#countdown")
    assert a.is_disabled("#finish") and a.is_disabled("#answer")
    a.fill("#incoming",offer)
    click(a,"Finish pairing")
    wait(a,"Expected an answer","#pairHint")
    assert a.input_value("#outgoing")==offer
    b.fill("#incoming", offer)
    click(b, "Answer")
    b.wait_for_function("() => document.querySelector('#outgoing').value.includes('answer')")
    answer = b.input_value("#outgoing")
    assert b.input_value("#incoming") == ""
    stale = json.loads(answer)
    stale["session"] = "00000000-0000-4000-8000-000000000000"
    a.fill("#incoming",json.dumps(stale))
    click(a,"Finish pairing")
    wait(a,"Wrong session","#pairHint")
    a.fill("#incoming",answer)
    click(a, "Finish pairing")
    for p in (a, b):
        wait(p, "open", "#connection")
        wait(p, "Peers 1", "#stats")
        assert not p.inner_text("#countdown")
    print("Pair seconds", round(time.perf_counter() - start, 3))
    click(a, "Remote 32")
    wait(a, "Connect a willing helper")
    assert a.is_disabled("#allow") and not b.is_checked("#allow")
    b.locator('label[for="allow"]').tap()
    wait(b, "local training enabled", "#connection")
    wait(a, "training enabled", "#connection")
    b.uncheck("#allow")
    wait(a, "training off", "#connection")
    b.check("#allow")
    wait(a, "training enabled", "#connection")

with sync_playwright() as runtime:
    browser = runtime.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    print(browser.version)
    a = browser.new_context().new_page()
    b = browser.new_context(has_touch=True, viewport={"width":390,"height":844}).new_page()
    try:
        for page in (a, b):
            page.on("console", lambda m: errors.append(m.text[:180]) if m.type == "error" else None)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("response", lambda r: errors.append(r.url) if r.status >= 400 else None)
            page.goto(url, wait_until="networkidle")
            wait(page, "IndexedDB", "#stats")
            assert page.is_disabled("#allow")
        click(a, "Local 32")
        wait(a, "Updates")
        pair(a, b)
        connected = time.perf_counter()
        click(a, "Remote 32")
        wait(a, "Verified candidate")
        print("Remote including verification seconds",round(time.perf_counter()-connected,3))
        click(a, "Save passing candidate")
        wait(a, "No eligible model")
        click(a, "Offer Q1")
        wait(b, "Q1 offered")
        click(b, "Request Q1")
        wait(b, "Replica verified")
        click(b, "Save replica")
        wait(b, "Replica saved")
        click(a, "Start habitat")
        wait(a, "Habitat running")
        for p in (a,b):
            p.check("#share")
        wait(a, "sharing enabled", "#connection")
        a.wait_for_timeout(1200)
        click(a, "Send samples")
        wait(b, "Validated transitions")
        click(a, "Local 32")
        a.wait_for_function("() => document.querySelector('#log').innerText.startsWith('Updates 733 ')")
        a.wait_for_timeout(2000)
        print("Connected sample seconds", round(time.perf_counter()-connected,3))
        for p in (a,b):
            cdp = p.context.new_cdp_session(p)
            print(p.inner_text("#stats"),p.inner_text("#log"),cdp.send("Runtime.getHeapUsage"))
            cdp.detach()
        click(a, "Remote 256")
        wait(b, "Accepted 256")
        interrupted=time.perf_counter()
        b.reload(wait_until="networkidle")
        wait(a, "Interrupted")
        print("Reload and detection seconds",round(time.perf_counter()-interrupted,3))
        wait(b, "replica available", "#stats")
        assert "replica absent" in a.inner_text("#stats")
        pair(a, b)
        click(a, "Retry")
        wait(b, "Accepted 256")
        a.wait_for_function("() => document.querySelector('#log').innerText.startsWith('Verified candidate 8a48239176')", timeout=55000)
        a.wait_for_timeout(2100)
        click(a,"Remote 256")
        b.wait_for_function("() => document.querySelector('#log').innerText.split('Accepted 256').length >= 3")
        click(a,"Cancel")
        wait(b,"Interrupted")
        wait(a,"open","#connection")
        click(a, "Disconnect")
        wait(b, "closed", "#connection")
        assert b.is_disabled("#allow") and not b.is_checked("#allow")
        assert not errors, errors
        print("PASS",a.inner_text("#log"))
    finally:
        for p in (a,b):
            print(p.inner_text("body")[-720:])
        browser.close()
