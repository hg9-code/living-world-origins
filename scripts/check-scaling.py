"""Ephemeral service, independent browser contexts, no persistent credentials."""
import os, secrets, subprocess, tempfile, time, re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
base=os.getenv('PREVIEW_URL','http://localhost:4173/')
origin=urlsplit(base)
keys=[secrets.token_hex(24) for _ in range(3)]
errors=[]
def wait(p,sel,value):
    p.locator('#'+sel).filter(has_text=value).wait_for(timeout=20000)
def click(p,label):
    p.get_by_role('button',name=label,exact=True).click()
def info(p):
    for k in ['status','diagnostics','links','notice','events']:
        print(p.inner_text('#'+k))
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as runtime:
    server=subprocess.Popen(['node','scripts/relay.mjs'],env=dict(os.environ,PORT='8788',LEDGER=tmp+'/test.db',UI_ORIGIN=origin.scheme+'://'+origin.netloc,VOTER_KEYS=','.join(keys)))
    browser=runtime.chromium.launch()
    print(browser.version)
    def new(query,seat=None):
        p=browser.new_context(viewport={'width':860,'height':520}).new_page()
        p.on('pageerror',lambda e: errors.append(str(e)))
        if seat is not None:p.on('dialog',lambda dialog:dialog.accept(keys[seat]))
        p.goto(base+'?planet='+query+'&quality=LOW_MOBILE&service=http://127.0.0.1:8788')
        wait(p,'status','tick')
        return p
    try:
        for face in 'EWNSFB':
            a=new('host&face='+face)
            b=new('worker')
            b.check('#consent')
            for p in (a,b):p.locator('details details summary').click()
            click(a,'Pair by code')
            wait(a,'notice','Share pairing')
            b.fill('#room',a.input_value('#room'))
            click(b,'Pair by code')
            wait(a,'links',re.compile('ready.*lag 0'))
            click(a,'Assign '+face)
            wait(b,'status','LEASED')
            click(a,'Step')
            wait(b,'status','tick 1')
            print(face,a.inner_text('#events'))
            if face=='E':
                start=time.perf_counter()
                click(a,'Run')
                wait(a,'events','Nova E → F')
                click(a,'Pause')
                a.wait_for_timeout(500)
                print('distributed run seconds',time.perf_counter()-start)
                info(a)
            a.close()
            b.close()
        a=new('host&vote',0)
        b=new('host&vote',1)
        wait(a,'diagnostics','elected')
        c=new('host&vote',2)
        wait(a,'diagnostics','3/3')
        click(a,'Step')
        wait(a,'status','tick 1')
        t=time.perf_counter()
        a.close()
        wait(b,'diagnostics','elected')
        wait(b,'status','tick 1')
        print('failover seconds',time.perf_counter()-t)
        click(b,'Step')
        wait(b,'status','tick 2')
        c.close()
        wait(b,'diagnostics','1/3')
        click(b,'Step')
        wait(b,'notice','Waiting for elected')
        assert 'tick 2' in b.inner_text('#status')
        a=new('host&vote',0)
        wait(b,'diagnostics','elected')
        wait(b,'status','tick 2')
        info(b)
        # A network partition without pagehide or a graceful departure.
        spare=new('host&vote',2)
        wait(b,'diagnostics','3/3')
        t=time.perf_counter()
        b.context.set_offline(True)
        wait(a,'diagnostics','elected')
        wait(a,'status','tick 2')
        print('partition failover seconds',time.perf_counter()-t)
        click(a,'Step')
        wait(a,'status','tick 3')
        b.context.set_offline(False)
        wait(b,'diagnostics','leader 0')
        click(b,'Step')
        wait(b,'notice','Waiting for elected')
        assert 'elected' not in b.inner_text('#diagnostics')
        assert not errors,errors
        print('PASS')
    finally:
        for context in browser.contexts:
            for p in context.pages:
                if p.locator('#notice').count():info(p)
        print(errors)
        browser.close()
        server.terminate()
        server.wait()
