import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from playwright.sync_api import expect
reset()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=ARGS)
    boss = User(br,'boss',1440,900).signup()
    api('role', {'username':'boss','role':'creator'})
    alice = User(br,'alice',375,667,True).signup()
    boss.page.reload(); boss.page.wait_for_selector('.tab[data-tab=admin]')
    p=boss.page
    p.click('.tab[data-tab=admin]')
    expect(p.locator('.control-center')).to_be_visible()
    expect(p.locator('.control-metric')).to_have_count(6)
    expect(p.locator('.control-hub .hub-item')).to_have_count(6)
    expect(p.locator('.control-access')).to_have_text('Создатель')
    expect(p.locator('.control-metric').first.locator('b')).to_have_text('2')
    p.locator('.control-refresh').click()
    expect(p.locator('.control-status')).to_contain_text('Обновлено')
    for w, hh in [(1440,900),(320,568)]:
        p.set_viewport_size({'width':w,'height':hh})
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
        boss.shot('control_center_'+str(w))
    expect(p.locator('.control-chart')).to_have_count(2)
    assert p.locator('.control-metric').first.evaluate("(e) => getComputedStyle(e).animationName") == 'delta-reveal'
    assert p.locator('.control-ring').first.evaluate("(e) => getComputedStyle(e).animationName") == 'delta-ring'
    assert p.locator('.control-track > span').first.evaluate("(e) => getComputedStyle(e).animationName") == 'delta-grow'
    p.emulate_media(reduced_motion='reduce')
    assert p.locator('.control-metric').first.evaluate("(e) => getComputedStyle(e).animationName") == 'none'
    assert p.locator('.control-ring').first.evaluate("(e) => getComputedStyle(e).animationName") == 'none'
    p.emulate_media(reduced_motion='no-preference')
    p.locator('.hub-item b',has_text='Статистика').click()
    expect(p.locator('.control-stat-grid .stat-tile')).to_have_count(10)
    expect(p.locator('.control-chart')).to_have_count(3)
    expect(p.locator('.control-ring')).to_have_count(2)
    expect(p.locator('.control-gauge').filter(has_text='Успешные звонки за сутки')).to_contain_text('—')
    assert p.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
    boss.shot('control_stats_mobile')
    p.set_viewport_size({'width':1440,'height':900})
    boss.shot('control_stats_desktop')
    p.locator('.page-back').click()
    p.locator('.hub-item b',has_text='Люди').click()
    expect(p.locator('.control-search input')).to_be_visible()
    p.locator('.control-search input').fill('alice')
    p.locator('.admin-user',has_text='alice').click()
    expect(p.locator('.control-user-hero')).to_be_visible()
    p.locator('.ban-box button',has_text='Модератор').click()
    expect(p.locator('.ban-box',has_text='Сейчас: Модератор')).to_be_visible()
    alice.page.reload()
    expect(alice.page.locator('.tab[data-tab=admin]')).to_be_visible()
    alice.page.click('.tab[data-tab=admin]')
    expect(alice.page.locator('.control-access')).to_have_text('Модератор')
    expect(alice.page.locator('.control-metric')).to_have_count(0)
    expect(alice.page.locator('.control-tools')).to_have_count(0)
    expect(alice.page.locator('.hub-item')).to_have_count(1)
    assert not [e for e in boss.errors+alice.errors if 'pageerror' in e]
    br.close()
print('CONTROL CENTER OK')
