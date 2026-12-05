"""Scroll fades (styles/39-scroll-fade.css): a list that runs past its edge fades
there, only on the side that has more to scroll, and a list that fits never
fades. Menus fade with a strip of their own background, which takes no room.

Usage: python3 scripts/e2e-scroll-fade.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

# The two stops of the mask that say how far each edge fades, in px: [top, bottom]
EDGES = """(sel) => {
  const el = document.querySelector(sel)
  const cs = getComputedStyle(el)
  return [parseFloat(cs.getPropertyValue('--h-fade-top')) * 24, parseFloat(cs.getPropertyValue('--h-fade-bottom')) * 24]
}"""
STRIPS = """() => {
  const el = document.querySelector('.h-menu:not([hidden])')
  return [getComputedStyle(el, '::before').opacity, getComputedStyle(el, '::after').opacity, el.scrollHeight]
}"""

def settle(p):
    # Scroll timelines update on the next frame
    p.evaluate('() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1100, 'height': 900})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    if not p.evaluate("CSS.supports('animation-timeline: scroll()')"):
        print('SKIP this browser has no scroll timelines: lists keep plain edges')
        b.close(); sys.exit(0)

    # -- The file tree: tall window, everything fits, nothing fades
    tree = '.h-tree-wrap'
    fits = p.evaluate(f"document.querySelector('{tree}').scrollHeight <= document.querySelector('{tree}').clientHeight")
    check('a tree that fits has sharp edges', fits and p.evaluate(EDGES, tree) == [0, 0], p.evaluate(EDGES, tree))

    # Short window: the tree scrolls
    p.set_viewport_size({'width': 1100, 'height': 360})
    for row in p.locator('.h-tree-row[aria-expanded="false"]').all():
        try: row.click(timeout=500)
        except Exception: pass
    p.evaluate(f"document.querySelector('{tree}').scrollTop = 0"); settle(p)
    check('at the top, only the bottom edge fades', p.evaluate(EDGES, tree) == [0, 24], p.evaluate(EDGES, tree))
    p.evaluate(f"(el => el.scrollTop = (el.scrollHeight - el.clientHeight) / 2)(document.querySelector('{tree}'))"); settle(p)
    mid = p.evaluate(EDGES, tree)
    check('in the middle, both edges fade', mid[0] > 0 and mid[1] > 0, mid)
    p.evaluate(f"document.querySelector('{tree}').scrollTop = 1e6"); settle(p)
    check('at the end, only the top edge fades', p.evaluate(EDGES, tree) == [24, 0], p.evaluate(EDGES, tree))
    p.evaluate(f"document.querySelector('{tree}').scrollTop = 0"); settle(p)

    # -- A menu that scrolls (the file menu on a short window)
    p.set_viewport_size({'width': 1100, 'height': 300})
    p.locator('.h-tree-row').first.click(button='right')
    p.wait_for_selector('.h-menu:not([hidden])'); settle(p)
    top = p.evaluate(STRIPS)
    check('a scrolling menu: at the top, only the bottom strip shows', top[:2] == ['0', '1'], top)
    p.evaluate("document.querySelector('.h-menu:not([hidden])').scrollTop = 1e6"); settle(p)
    end = p.evaluate(STRIPS)
    check('at the end, only the top strip shows', end[:2] == ['1', '0'], end)
    p.keyboard.press('Escape')

    # The same menu with room to spare: no strips, and they took no room before either
    p.set_viewport_size({'width': 1100, 'height': 900})
    p.locator('.h-tree-row').first.click(button='right')
    p.wait_for_selector('.h-menu:not([hidden])'); settle(p)
    tall = p.evaluate(STRIPS)
    check('a menu that fits shows no strips', tall[:2] == ['0', '0'], tall)
    check('the strips take no room: the menu is as tall as when it scrolled', tall[2] == top[2], [tall[2], top[2]])
    wide = p.evaluate("(el => [el.scrollWidth, el.clientWidth])(document.querySelector('.h-menu:not([hidden])'))")
    check('the strips reach over the padding without making the menu scroll sideways', wide[0] <= wide[1], wide)
    p.keyboard.press('Escape')

    # Strips reach the menu's very edge, over its padding, so no sliver of a row shows below them
    p.set_viewport_size({'width': 1100, 'height': 300})
    p.locator('.h-tree-row').first.click(button='right')
    p.wait_for_selector('.h-menu:not([hidden])'); settle(p)
    gap = p.evaluate("""() => {
      const el = document.querySelector('.h-menu:not([hidden])')
      const cs = getComputedStyle(el, '::after')
      return [cs.bottom, cs.marginBottom, cs.marginLeft, getComputedStyle(el).paddingBottom]
    }""")
    check('the bottom strip is pulled out over the padding', gap[0] == '-' + gap[3] and gap[1] == '-' + gap[3] and gap[2] == '-' + gap[3], gap)
    p.keyboard.press('Escape')

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
