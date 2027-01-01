# Browser smoke test of the seasonal design against the in-memory backend only.
import os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from playwright.sync_api import expect

reset()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=ARGS)
    a = User(br, 'winteralice', 1440, 900).signup()
    b = User(br, 'winterbobby', 320, 568, True).signup()
    a.open_dm('winterbobby')
    a.send('winter smoke')
    b.open_chat('winteralice')
    b.wait_text('winter smoke')
    for u in (a,b):
        p=u.page
        tab(p,'themes')
        p.locator('.theme-card',has_text='Полярная ночь').click()
        expect(p.locator('html')).to_have_attribute('data-style','winter')
        for mode,label in [('light','Светлая'),('dark','Тёмная')]:
            p.locator('.segmented button',has_text=label).click()
            expect(p.locator('html')).to_have_attribute('data-mode',mode)
            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        p.reload()
        p.wait_for_selector('#app')
        expect(p.locator('html')).to_have_attribute('data-style','winter')
        tab(p,'chats')
        u.open_chat('winterbobby' if u is a else 'winteralice')
        u.wait_text('winter smoke')
        u.shot('winter_chat_'+str(p.viewport_size['width']))
        tab(p,'shop')
        expect(p.locator('.winter-card')).to_have_count(6)
        assert p.locator('.shop-card').first.get_attribute('data-kind') == 'l_solstice'
        expect(p.locator('.winter-hero')).to_be_visible()
        assert p.locator('.winter-hero').evaluate("(e) => getComputedStyle(e).animationName") == 'delta-reveal'
        assert p.locator('.winter-card').first.evaluate("(e) => getComputedStyle(e).animationName") == 'delta-reveal'
        p.emulate_media(reduced_motion='reduce')
        assert p.locator('.winter-card').first.evaluate("(e) => getComputedStyle(e).animationName") == 'none'
        p.emulate_media(reduced_motion='no-preference')
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        assert p.evaluate("""() => new Promise(resolve => {
          const img=new Image(); img.onload=()=>resolve(img.naturalWidth>0); img.onerror=()=>resolve(false);
          img.src='img/winter-2027.webp';
        })""")
        u.shot('winter_shop_'+str(p.viewport_size['width']))
        assert not [e for e in u.errors if 'pageerror' in e], u.errors
    br.close()
print('WINTER UI OK')
