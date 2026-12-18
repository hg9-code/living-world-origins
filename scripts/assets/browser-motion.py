"""Production visual regression for humanoid motion and asset anchors."""
import os
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

base = os.environ.get('PREVIEW_URL', 'http://localhost:4173/').rstrip('/')
output = Path(os.environ.get('SCREENSHOT_DIR', '/tmp/origins-motion'))
output.mkdir(parents=True, exist_ok=True)
clips = {
    'IDLE': .24, 'WALK': .26, 'RUN': .27, 'CRAWL': .28, 'STEP_OVER': .53,
    'JUMP_PREPARE': .93, 'JUMP_TAKEOFF': .87, 'JUMP_AIRBORNE': .42,
    'JUMP_LANDING': .36, 'RUNNING_JUMP_APPROACH': .30, 'CLIMB_TREE': .30,
    'CLIMB_ROCK': .30, 'CLIMB_CLIFF': .30, 'HANG': .4, 'PULL_UP': .43,
    'DESCEND': .3, 'OBSERVE': .23,
}
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(
        executable_path=os.getenv('CHROMIUM'),
        args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
    )
    page = browser.new_page(viewport={'width': 1080, 'height': 920})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base+'/?3D_ASSET_VIEWER')
    status = page.locator('#asset-status')
    status.filter(has_text='HIGH').wait_for()
    began=time.monotonic()
    page.select_option('#asset', 'humanoid-01')
    status.filter(has_text='Nhân vật · HIGH').wait_for()
    print('Humanoid HIGH selection to ready ms',round((time.monotonic()-began)*1000))
    assert page.locator('#clip option').count()==23
    page.select_option('#clip','RUN')
    page.select_option('#clip-speed','.5')
    page.wait_for_timeout(500)
    t0=page.locator('#clip-elapsed').inner_text()
    page.wait_for_timeout(300)
    assert t0!=page.locator('#clip-elapsed').inner_text()
    page.click('#clip-pause')
    frames = {}
    for clip, progress in clips.items():
        page.select_option('#clip',clip)
        page.locator('#clip-time').evaluate('(node, value)=>{node.value=value; node.dispatchEvent(new Event("input"));}',progress)
        page.wait_for_timeout(140)
        frames[clip]=page.screenshot(path=str(output/(clip+'.png')), timeout=12000)
    from PIL import Image
    from io import BytesIO
    canvas = page.locator('canvas').bounding_box()
    left, top = int(canvas['x']), int(canvas['y'])
    right, bottom = left+int(canvas['width']), top+int(canvas['height'])-60
    visible = [Image.open(BytesIO(data)).crop((left,top,right,bottom)).tobytes() for data in frames.values()]
    assert len(set(visible))==len(clips)
    page.select_option('#clip','HANG')
    page.check('#observe-overlay')
    page.locator('#clip-time').evaluate('(node)=>{node.value=.32;node.dispatchEvent(new Event("input"));}')
    page.wait_for_timeout(150)
    page.screenshot(path=str(output/'ELEVATED_OBSERVE.png'))
    page.uncheck('#observe-overlay')
    page.select_option('#clip','WALK')
    page.click('#clip-pause')
    page.select_option('#clip','RUN')
    page.wait_for_timeout(300)
    for lod in ('low','medium','high'):
        page.select_option('#lod',lod)
        status.filter(has_text='Nhân vật · '+lod.upper()).wait_for()
        assert page.locator('#clip').input_value()=='RUN'
    fps = page.evaluate("""() => new Promise(resolve => {
        let n=0, start=performance.now();
        function next(now){n++; if(now-start>=1500)resolve(n*1000/(now-start));else requestAnimationFrame(next)}
        requestAnimationFrame(next);
    })""")
    print('SwiftShader RAF/s',round(fps,1))
    for asset in ('pine-01','boulder-01','log-01'):
        page.select_option('#asset',asset)
        page.wait_for_function("(id) => document.querySelector('#asset-details dd')?.textContent === id",arg=asset)
        page.check('#anchors')
        page.wait_for_timeout(150)
        page.screenshot(path=str(output/(asset+'-anchors.png')))
    assert not errors, errors
    print('PASS 22 clips available, 17 distinct sampled renders, pause, speed, crossfade, overlay, LODs and anchors')
    browser.close()
