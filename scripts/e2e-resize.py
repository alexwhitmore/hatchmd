"""Drag the sidebar and the right panel wider, from the keyboard too, and they stay that way.

Usage: python3 scripts/e2e-resize.py <url> [screenshot dir]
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

width = lambda p, sel: round(p.locator(sel).bounding_box()['width'])

def drag(p, sel, dx):
    box = p.locator(sel).bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + 300
    p.mouse.move(x, y)
    p.mouse.down()
    p.mouse.move(x + dx / 2, y, steps=4)
    p.mouse.move(x + dx, y, steps=4)
    p.mouse.up()

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1400, 'height': 860})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    SIDE, SIDE_H = '.h-sidebar', '.h-sidebar .h-resize'
    start = width(p, SIDE)
    drag(p, SIDE_H, 80)
    check('dragging the edge widens the sidebar', abs(width(p, SIDE) - (start + 80)) <= 2, f'{start} -> {width(p, SIDE)}')
    drag(p, SIDE_H, 600)
    check('up to a limit', width(p, SIDE) == 420, str(width(p, SIDE)))
    check('no text gets selected while dragging', p.evaluate("getSelection().toString()") == '')

    p.locator(SIDE_H).focus()
    p.keyboard.press('Home')
    check('Home makes it as narrow as it goes', width(p, SIDE) == 200, str(width(p, SIDE)))
    p.keyboard.press('ArrowRight')
    check('arrows move it 16px', width(p, SIDE) == 216, str(width(p, SIDE)))
    check('it says how wide it is', p.locator(SIDE_H).get_attribute('aria-valuenow') == '216')

    p.evaluate("__hatch.togglePanel('outline:outline')")
    p.wait_for_selector('.h-rightpanel .h-resize')
    PANEL = '.h-rightpanel'
    pstart = width(p, PANEL)
    drag(p, '.h-rightpanel .h-resize', -100)
    check('dragging left widens the right panel', abs(width(p, PANEL) - (pstart + 100)) <= 2, f'{pstart} -> {width(p, PANEL)}')
    if SHOTS: p.screenshot(path=f'{SHOTS}/resize-light.png')

    p.reload()
    p.wait_for_selector('.h-editor h1')
    p.wait_for_selector(PANEL)
    check('both widths are kept after a reload', width(p, SIDE) == 216 and abs(width(p, PANEL) - (pstart + 100)) <= 2, f'{width(p, SIDE)} {width(p, PANEL)}')

    box = p.locator(SIDE_H).bounding_box()
    p.mouse.dblclick(box['x'] + 3, box['y'] + 300)
    check('a double-click puts it back', width(p, SIDE) == start, str(width(p, SIDE)))

    # The panel never gets narrower than its row of tabs
    drag(p, '.h-rightpanel .h-resize', 600)
    fits = "(() => { const r = document.querySelector('.h-rightpanel').getBoundingClientRect(); return [...document.querySelectorAll('.h-rightpanel-tools button')].every(b => { const x = b.getBoundingClientRect(); return x.left >= r.left && x.right <= r.right }) })()"
    check('dragging the panel narrow keeps every tab whole', p.evaluate(fits), str(width(p, PANEL)))
    p.evaluate("__hatch.platform.settings.set('panelWidth', 200)")
    p.reload()
    p.wait_for_selector(PANEL)
    p.wait_for_timeout(300)
    check('and a width kept from before that is too narrow widens to fit', p.evaluate(fits), str(width(p, PANEL)))

    p.set_viewport_size({'width': 390, 'height': 800})
    p.wait_for_timeout(300)
    check('no handles on a phone', p.locator('.h-resize:visible').count() == 0)

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
