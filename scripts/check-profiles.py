"""Browser profile smoke checks. Touch emulation, no physical device claims."""
import os
from playwright.sync_api import sync_playwright
base = os.getenv('PREVIEW_URL', 'http://localhost:4173/')
with sync_playwright() as runtime:
    browser = runtime.chromium.launch()
    print(browser.version)
    for name in ['LOW_MOBILE','MID_MOBILE','DESKTOP_INTEGRATED','DESKTOP_HIGH','AUTO']:
        mobile = 'MOBILE' in name
        page = browser.new_page(viewport={'width':390 if mobile else 1000,'height':750},
                                is_mobile=mobile, has_touch=mobile)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(base+'?planet&quality='+name)
        page.locator('#diagnostics').filter(has_text=name).wait_for()
        def press(label):
            button = page.get_by_role('button',name=label,exact=True)
            button.tap() if mobile else button.click()
        press('Survey')
        page.select_option('#track','Scout1')
        press('Step')
        page.locator('#status').filter(has_text='tick 1').wait_for()
        press('Follow')
        press('+')
        page.wait_for_timeout(1300)
        print(name,page.inner_text('#diagnostics'))
        assert 'Surveying' in page.inner_text('#diagnostics')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert page.evaluate("document.querySelector('canvas').getContext('webgl2').isContextLost()===false")
        if os.getenv('CAPTURE'):
            page.screenshot(path=os.path.join(os.environ['CAPTURE'],name+'.png'))
        assert not errors,errors
        page.close()
    browser.close()
    print('PASS')
