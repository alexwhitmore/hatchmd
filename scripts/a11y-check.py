"""Keyboard and focus regression checks from accessibility audit 1.

Usage: python3 scripts/a11y-check.py <url>
"""
import sys
URL = sys.argv[1].rstrip("/") + "/?e2e"
from playwright.sync_api import sync_playwright
from hatch_browser import launch
ok=True
def check(n,c,d=''):
    global ok; print(('PASS ' if c else 'FAIL ')+n+('' if c else f' [{d}]')); ok=ok and c
act = lambda p: p.evaluate("(()=>{const a=document.activeElement;return a?(a.getAttribute('role')||a.tagName)+':'+(a.getAttribute('aria-label')||a.textContent||'').trim().slice(0,30):'none'})()")
with sync_playwright() as pw:
    b=launch(pw, args=['--no-sandbox'])
    p=b.new_page(viewport={'width':1440,'height':900})
    p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)
    # Note actions menu by keyboard
    p.focus('button[aria-label="Note actions"]'); p.keyboard.press('Enter'); p.wait_for_timeout(200)
    # The note's menu can be searched, so its field takes focus. Arrows go to the rows
    check('menu takes focus', act(p) == 'INPUT:Search actions', act(p))
    # Opened from the keyboard it is simply there, with no entrance
    dur = lambda: p.evaluate("getComputedStyle(document.querySelector('.h-menu')).animationDuration")
    check('a menu opened by keyboard has no entrance', dur() == '0s', dur())
    p.mouse.move(5, 5); p.wait_for_timeout(50)
    check('moving the mouse after does not replay it', dur() == '0s' and p.evaluate("document.querySelector('.h-menu').getAnimations().every(a => a.playState === 'finished')"), dur())
    p.keyboard.press('ArrowDown')
    check('arrow down reaches the rows', act(p).startswith('menuitem'), act(p))
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    check('Escape closes menu and returns focus', p.locator('.h-menu:not([hidden])').count()==0 and 'Note actions' in act(p), act(p))
    p.click('button[aria-label="Note actions"]'); p.wait_for_timeout(50)
    check('a menu opened by mouse eases in', dur() != '0s', dur())
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    # tree context menu
    p.focus('[role=treeitem][tabindex="0"]'); p.keyboard.press('Shift+F10'); p.wait_for_timeout(200)
    check('tree context menu takes focus', act(p).startswith('menuitem'), act(p)); p.keyboard.press('Escape')
    # settings focus return
    p.focus('button[aria-label="Settings"]'); p.keyboard.press('Enter'); p.wait_for_timeout(300)
    p.keyboard.press('Escape'); p.wait_for_timeout(300)
    check('settings returns focus to opener', act(p)=='BUTTON:Settings', act(p))
    # palette returns focus
    p.focus('button[aria-label="Settings"]'); p.keyboard.press('Control+k'); p.wait_for_timeout(200); p.keyboard.press('Escape'); p.wait_for_timeout(200)
    check('palette returns focus to opener', act(p)=='BUTTON:Settings', act(p))
    # checkbox semantics
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_timeout(500)
    check('task checkbox has state on first render', p.locator('.h-check[aria-checked="true"]').count()>=1)
    # skip link
    p.keyboard.press('Shift+Tab'); 
    p.evaluate("document.querySelector('.h-skip').focus()"); p.keyboard.press('Enter'); p.wait_for_timeout(200)
    check('skip link lands in the editor', 'h-editor' in p.evaluate("document.activeElement.className"))
    ph=b.new_page(viewport={'width':390,'height':844}, is_mobile=True, has_touch=True)
    ph.goto(URL); ph.wait_for_selector('.h-editor h1'); ph.wait_for_timeout(400)
    ph.click('.h-sidebar-toggle'); ph.wait_for_timeout(350)
    check('drawer takes focus', ph.evaluate("!!document.activeElement.closest('.h-sidebar')"))
    check('page behind drawer is inert', ph.evaluate("document.getElementById('h-main').hasAttribute('inert')"))
    check('toggle reports expanded', ph.get_attribute('.h-sidebar-toggle','aria-expanded')=='true')
    ph.keyboard.press('Escape'); ph.wait_for_timeout(300)
    check('Escape closes drawer', ph.evaluate("!document.querySelector('.h-sidebar').classList.contains('open')"))
    b.close()
print('all passed' if ok else 'FAILURES')
