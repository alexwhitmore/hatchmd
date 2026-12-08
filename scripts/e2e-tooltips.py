"""Tooltips on icon buttons: what each one does, and its shortcut.

Usage: python3 scripts/e2e-tooltips.py <url> [screenshot dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

base = sys.argv[1].rstrip('/')
url = base + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

TIP = '.h-tooltip:not([hidden])'
tip_text = lambda p: p.evaluate("document.querySelector('.h-tooltip:not([hidden])')?.textContent ?? ''")
shown = lambda p: p.evaluate("!!document.querySelector('.h-tooltip:not([hidden])')")

def hover_wait(p, el, ms=1500):
    el.hover()
    try:
        p.wait_for_selector(TIP, timeout=ms)
        return True
    except Exception:
        return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.togglePanel('outline:outline')")
    p.wait_for_selector('.h-rightpanel-tab')

    # -- hover: after a short wait, then at once along the row ------------------------
    tabs = p.locator('.h-rightpanel-tab')
    first = tabs.nth(0)
    first.hover()
    p.wait_for_timeout(150)
    check('not at once on the first hover', not shown(p))
    check('shows after a short wait', hover_wait(p, first))
    check('the tab says what it is, with its shortcut', tip_text(p).startswith('Outline') and 'O' in tip_text(p) and p.locator(f'{TIP} kbd').count() >= 2, tip_text(p))
    check('the browser tooltip is gone', first.get_attribute('title') is None)
    check('it is hidden from screen readers (the name already says it)', p.locator('.h-tooltip').get_attribute('aria-hidden') == 'true')
    box, tip = first.bounding_box(), p.locator(TIP).bounding_box()
    check('it sits just below the button', 0 <= tip['y'] - (box['y'] + box['height']) <= 10, f'{box} {tip}')
    check('inside the window', tip['x'] >= 0 and tip['x'] + tip['width'] <= 1280)
    if SHOTS: p.screenshot(path=f'{SHOTS}/tooltip-light.png', clip={'x': 880, 'y': 0, 'width': 400, 'height': 120})
    tabs.nth(2).hover()
    p.wait_for_timeout(50)
    graph = tabs.nth(2).get_attribute('aria-label')
    check('moving to the next tab shows its tooltip at once', shown(p) and tip_text(p).startswith(graph or '?'), tip_text(p))
    check('pointer events pass through it', p.evaluate("getComputedStyle(document.querySelector('.h-tooltip')).pointerEvents") == 'none')

    # -- a press hides it, until the pointer leaves -----------------------------------
    p.mouse.down(); p.mouse.up()
    p.wait_for_timeout(500)
    check('a press hides it', not shown(p))
    p.mouse.move(640, 500)
    p.wait_for_timeout(600)
    check('leaving the row hides it', not shown(p))

    # -- Escape -------------------------------------------------------------------------
    hover_wait(p, p.locator('.h-sidebar-toggle'))
    # Ctrl+Shift+\ off a Mac (commands.ts sidebarHotkey): one keycap per key
    check('the sidebar button names its shortcut', 'Hide sidebar' in tip_text(p) and p.locator(f'{TIP} kbd').count() == 3, tip_text(p))
    p.keyboard.press('Escape')
    check('Escape hides it', not shown(p))

    # -- keyboard focus shows it -----------------------------------------------------
    p.mouse.move(640, 500)
    p.wait_for_timeout(600)
    p.locator('.h-rightpanel-tab[aria-selected="true"]').focus()
    p.keyboard.press('ArrowRight')
    p.wait_for_timeout(900)
    check('focus from the keyboard shows it', shown(p))

    # -- an icon button with a longer name shows its short tooltip ------------------------
    p.mouse.move(640, 500)
    p.wait_for_timeout(600)
    settings = p.get_by_role('button', name='Settings', exact=True)
    hover_wait(p, settings)
    check('the settings button shows its shortcut', tip_text(p).startswith('Settings') and p.locator(f'{TIP} kbd').count() == 2, tip_text(p))
    box, tip = settings.bounding_box(), p.locator(TIP).bounding_box()
    check('near the bottom it goes above', tip['y'] + tip['height'] <= box['y'], f'{box} {tip}')

    # -- dark --------------------------------------------------------------------------
    if SHOTS:
        p.evaluate('__hatch.toggleDark()')
        p.mouse.move(640, 500); p.wait_for_timeout(600)
        hover_wait(p, tabs.nth(0))
        p.screenshot(path=f'{SHOTS}/tooltip-dark.png', clip={'x': 880, 'y': 0, 'width': 400, 'height': 120})

    # -- a name cut off with an ellipsis shows in full, a short one shows nothing -----
    long_name = 'Quarterly planning notes for the northwind industries holdings board and its many committees'
    p.evaluate("""async (n) => { await __hatch.state.vault.fs.writeText(n + '.md', '# x\\n'); await __hatch.state.vault.syncFromDisk() }""", long_name)
    p.mouse.move(900, 700); p.wait_for_timeout(700)
    cut = p.locator(f'[role=treeitem][data-path="{long_name}.md"] .h-tree-label')
    check('a cut-off note name shows its tooltip', hover_wait(p, cut))
    check('the tooltip has the whole name', tip_text(p) == long_name, tip_text(p))
    p.mouse.move(900, 700); p.wait_for_timeout(700)
    short = p.locator('[role=treeitem][data-path="Welcome.md"] .h-tree-label')
    check('a name that fits shows none', not hover_wait(p, short, 900))
    p.mouse.move(900, 700); p.wait_for_timeout(300)

    # -- touch shows none --------------------------------------------------------------
    t = b.new_context(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True)
    tp = t.new_page()
    tp.goto(url)
    tp.wait_for_selector('.h-editor h1')
    tp.locator('.h-panel-toggle, .h-mobile-search').first.tap()
    tp.wait_for_timeout(700)
    check('a tap shows no tooltip', not shown(tp))
    t.close()

    check('no page errors', not errors, '; '.join(errors))
    b.close()

print(f'\n{"All" if not failures else "Not all"} tooltip checks passed' + (f' ({len(failures)} failed)' if failures else ''))
sys.exit(1 if failures else 0)
