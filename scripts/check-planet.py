"""Three isolated browser clients. PREVIEW_URL includes the deployment prefix."""
import os
import time
import re
from playwright.sync_api import sync_playwright

url = os.getenv("PREVIEW_URL","http://localhost:4173/")
errors=[]
def click(p,name):
    p.get_by_role("button",name=name,exact=True).click()
def wait(p,key,text):
    p.locator("#"+key).filter(has_text=text).wait_for(timeout=30000)
def pair(a,b,slot):
    a.select_option("#slot",slot)
    if slot=="worker":
        b.check("#consent")
    click(a,"Create offer")
    a.wait_for_function("() => document.querySelector('#send').value.includes('offer')")
    b.fill("#receive",a.input_value("#send"))
    click(b,"Answer")
    b.wait_for_function("() => document.querySelector('#send').value.includes('answer')")
    a.fill("#receive",b.input_value("#send"))
    click(a,"Finish pairing")
    wait(a,"links",slot+" ready")
    wait(b,"status","REPLICA")
    wait(a,"links",re.compile(slot+" ready.*lag 0"))
def report(p):
    for k in ["#status","#links","#events","#notice","#position"]:
        print(p.inner_text(k))
def tick(p):
    return int(re.search(r'tick (\d+)',p.inner_text('#status'))[1])
with sync_playwright() as runtime:
    browser=runtime.chromium.launch(executable_path=os.getenv("CHROMIUM"))
    print(browser.version)
    clients=[]
    def new(role):
        p=browser.new_context(viewport={"width":840,"height":520}).new_page()
        clients.append(p)
        p.on("pageerror",lambda e: errors.append(str(e)))
        p.on("response",lambda r: errors.append(r.url) if r.status>=400 else None)
        p.goto(url+"?planet="+role,wait_until="networkidle")
        wait(p,"status","tick")
        return p
    try:
        a=new("host")
        print("started")
        b=new("worker")
        pair(a,b,"worker")
        print("paired")
        click(a,"Assign F")
        wait(b,"status","LEASED")
        c=new("viewer")
        pair(a,c,"viewer")
        print("viewer")
        start=time.perf_counter()
        click(a,"Run")
        a.wait_for_function("() => Number(document.querySelector('#status').innerText.match(/tick (\\d+)/)[1])>=18",timeout=60000)
        click(a,"Pause")
        a.wait_for_timeout(600)
        print("elapsed",time.perf_counter()-start)
        wait(a,"events","Nova E → F")
        wait(c,"position","Nova")
        wait(b,"position","Nova")
        click(a,"Snapshot")
        wait(a,"notice","Saved")
        report(a)
        for p in (a,b,c):
            print("heap",p.context.new_cdp_session(p).send("Runtime.getHeapUsage")["usedSize"])
        a.select_option("#slot","worker")
        b.close()
        wait(a,"status","UNAVAILABLE")
        before=tick(a)
        click(a,"Recover F")
        wait(a,"status","PAUSED")
        assert tick(a)==before
        click(a,"Step")
        wait(a,"status","tick "+str(before+1))
        report(a)
        b=new("worker")
        pair(a,b,"worker")
        click(a,"Assign F")
        wait(b,"status","LEASED")
        click(a,"Follow")
        click(a,"+")
        click(a,"Step")
        wait(b,"status","tick "+str(before+2))
        wait(a,"status","tick "+str(before+2))
        context=a.context
        a.close()
        wait(b,"status","FROZEN")
        wait(c,"status","FROZEN")
        restored=context.new_page()
        restored.goto(url+"?SPHERICAL_PLANET_DEMO",wait_until="networkidle")
        wait(restored,"status","tick 0")
        click(restored,"Restore")
        wait(restored,"notice","Restored")
        wait(restored,"status","tick "+str(before))
        click(restored,"Spawn NPC")
        restored.select_option("#track","Scout1", timeout=5000)
        wait(restored,"position","Scout1")
        assert not errors,errors
        print("PASS")
    finally:
        for p in clients:
            if not p.is_closed() and p.locator("#notice").count():
                report(p)
        print(errors)
        browser.close()
