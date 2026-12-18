"""Run against the production preview. All clients can disappear between samples."""
import os, subprocess, tempfile, time, json, urllib.request, re
from playwright.sync_api import sync_playwright
base=os.getenv('PREVIEW_URL','http://localhost:4173/')
endpoint='http://127.0.0.1:19015'
def tick():
    with urllib.request.urlopen(endpoint+'/state') as r:
        return json.load(r)['regions'][0]['tick']
with tempfile.TemporaryDirectory() as root:
    os.environ['HOST_VAULT']=root+'/authority'
    def launch():
        p=subprocess.Popen(['node','scripts/host/main.mjs','start','--dir',root+'/world','--port','19015','--ms','80'],stdout=subprocess.PIPE,text=True)
        assert 'listening' in p.stdout.readline()
        return p
    host=launch()
    try:
        with sync_playwright() as runtime:
            def connect():
                b=runtime.chromium.launch()
                p=b.new_page()
                p.goto(base+'?host='+endpoint)
                p.locator('#notice').filter(has_text='Tick').wait_for()
                return b,p
            browser,page=connect()
            browser.close()
            before=tick()
            time.sleep(1.6)
            after=tick()
            assert after>before
            browser,page=connect()
            assert int(re.search(r'Tick (\d+)',page.inner_text('#notice'))[1])>=after
            host.terminate()
            host.wait(timeout=8)
            page.locator('#notice').filter(has_text='Disconnected').wait_for()
            host=launch()
            page.locator('#notice').filter(has_text='Tick').wait_for()
            print('PASS closed',before,after,'reconnect',page.inner_text('#notice'))
            browser.close()
    finally:
        host.terminate()
        host.wait(timeout=8)
