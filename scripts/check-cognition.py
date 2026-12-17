"""Check learning, IndexedDB, file recovery and a real delegated cognitive region."""
import os
import json
from playwright.sync_api import sync_playwright

url = os.getenv("PREVIEW_URL","http://localhost:4173/")
errors = []
def click(page,label):
    page.get_by_role("button", name=label, exact=True).click()
def wait(page,selector,text):
    page.locator(selector).filter(has_text=text).wait_for(timeout=30000)
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    p = browser.new_page(viewport={"width":1000,"height":700})
    p.on("pageerror",lambda e: errors.append(str(e)))
    def start():
        p.goto(url+"?COGNITIVE_LEARNING_DEMO",wait_until="networkidle")
        wait(p,"#thought","Fern-E · Q1")
    start()
    click(p,"Run learning experiment")
    wait(p,"#study","Lifetime")
    print(p.inner_text("#study"))
    click(p,"Spawn NPC")
    p.wait_for_function("document.querySelector('#track').options.length>=6")
    click(p,"Run")
    p.wait_for_function("Number(document.querySelector('#status').innerText.match(/tick (\\d+)/)[1])>=20",timeout=60000)
    click(p,"Pause")
    p.wait_for_timeout(800)
    print(p.inner_text("#thought"))
    p.get_by_text("Inspect memory",exact=True).click()
    before = json.loads(p.inner_text("#records"))
    assert before['wins'] and before['links']
    click(p,"Save checkpoint")
    wait(p,"#notice","Saved")
    p.get_by_text("Private checkpoint file",exact=True).click()
    with p.expect_download() as download:
        click(p,"Export checkpoint")
    path = download.value.path()
    start()
    click(p,"Restore checkpoint")
    wait(p,"#notice","Restored")
    assert json.loads(p.text_content("#records"))==before
    start()
    p.set_input_files("#importMind",path)
    wait(p,"#notice","Restored")
    assert json.loads(p.text_content("#records"))==before
    print("Restored both",before['wins'])
    b=browser.new_page()
    b.goto(url+'?planet=worker&face=E',wait_until='networkidle')
    b.check("#consent")
    click(p,"Create offer")
    p.wait_for_function("document.querySelector('#send').value.includes('offer')")
    b.fill("#receive",p.input_value("#send"))
    click(b,"Answer")
    b.wait_for_function("document.querySelector('#send').value.includes('answer')")
    p.fill("#receive",b.input_value("#send"))
    click(p,"Finish pairing")
    wait(p,"#links","worker ready")
    p.wait_for_timeout(1800)
    click(p,"Assign E")
    wait(b,"#status","LEASED")
    tick=int(p.inner_text("#status").split("tick ")[1].split()[0])
    click(p,"Step")
    wait(p,"#status","tick "+str(tick+1))
    print("Delegated",p.inner_text("#links"))
    b.close()
    p.set_viewport_size({"width":390,"height":780})
    start()
    assert json.loads(p.text_content("#records"))['capacity']==3
    assert not errors,errors
    print("PASS",browser.version)
    browser.close()
