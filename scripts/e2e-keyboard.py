"""A phone's on-screen keyboard: menus open above it, never under it, and the status bar steps aside while writing.

Two kinds of phone browser are covered: one that lays the keyboard over the page and
shrinks only the visual viewport (iOS Safari; faked here by shrinking visualViewport),
and one that shrinks the whole window (a short viewport).

Usage: python3 scripts/e2e-keyboard.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

# The keyboard laid over the page: visualViewport gets shorter by __kb px, the window doesn't
FAKE_KEYBOARD = '''(() => {
  const real = window.visualViewport
  const fake = new EventTarget()
  let kb = 0
  for (const k of ['offsetLeft', 'offsetTop', 'width', 'scale', 'pageLeft', 'pageTop']) Object.defineProperty(fake, k, { get: () => real[k] })
  Object.defineProperty(fake, 'height', { get: () => real.height - kb })
  window.__keyboard = (n) => { kb = n; fake.dispatchEvent(new Event('resize')) }
  Object.defineProperty(window, 'visualViewport', { get: () => fake, configurable: true })
})()'''

# Put the caret at the end of the last paragraph whose bottom is above `y`
CARET_ABOVE = '''(y) => {
  const ps = [...document.querySelectorAll('.ProseMirror.h-editor > p')].filter((p) => p.textContent.trim() && p.getBoundingClientRect().bottom < y)
  const p = ps[ps.length - 1]
  const r = document.createRange(); r.selectNodeContents(p); r.collapse(false)
  const s = getSelection(); s.removeAllRanges(); s.addRange(r)
  p.closest('.ProseMirror').focus()
  return p.getBoundingClientRect().bottom
}'''
BOX = '''(sel) => { const e = document.querySelector(sel); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height } }'''
TOPBAR = "() => document.querySelector('.h-topbar').getBoundingClientRect().bottom"
STATUS_SHOWN = "() => { const s = document.querySelector('.h-statusbar'); return !!s && s.getBoundingClientRect().height > 0 }"

def phone(b, height):
    ctx = b.new_context(viewport={'width': 390, 'height': height}, is_mobile=True, has_touch=True, device_scale_factor=1)
    ctx.add_init_script(FAKE_KEYBOARD)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)
    return ctx, p, errors

def open_slash(p):
    # On a new line, as a person starts a block
    p.keyboard.press('Enter'); p.keyboard.type('/'); p.wait_for_selector('.h-slash:not([hidden])'); p.wait_for_timeout(120)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])

    # 1. Keyboard laid over the page (iOS Safari): 844 tall, keyboard 380, so 464 visible
    ctx, p, errors = phone(b, 844)
    check('the phone context has a touch pointer', p.evaluate("matchMedia('(hover: none) and (pointer: coarse)').matches"))
    check('status bar shows while reading', p.evaluate(STATUS_SHOWN))
    p.evaluate(CARET_ABOVE, 440)
    p.evaluate('__keyboard(380)'); p.wait_for_timeout(100)
    check('the root says a keyboard is open', p.evaluate("document.documentElement.dataset.keyboard") == 'open')
    check('--h-keyboard is its height', p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--h-keyboard').trim()") == '380px')
    check('status bar steps aside while writing', not p.evaluate(STATUS_SHOWN))
    p.wait_for_timeout(450)
    bar = p.evaluate(BOX, '.h-kbbar')
    check('the format bar sits on top of the keyboard', bar and abs(bar['bottom'] - (844 - 380)) <= 1, bar)
    check('the root knows how tall the format bar is', p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--h-kbbar').trim()") == f"{round(bar['h'])}px" if bar else False)
    p.keyboard.type(' word'); p.keyboard.press('Shift+ArrowLeft'); p.keyboard.press('Shift+ArrowLeft')
    p.tap('.h-kbbar [aria-label="Bold"]'); p.wait_for_timeout(80)
    check('Bold on the bar bolds the selection and keeps the focus', p.evaluate("!!getSelection().anchorNode?.parentElement?.closest('strong') && document.activeElement.classList.contains('ProseMirror')"))
    check('and shows as on', p.get_attribute('.h-kbbar [aria-label="Bold"]', 'aria-pressed') == 'true')
    p.keyboard.press('ArrowRight')
    before = p.evaluate("document.querySelector('.ProseMirror.h-editor').textContent")
    p.tap('.h-kbbar [aria-label="Insert"]'); p.wait_for_selector('.h-slash:not([hidden])')
    check('Insert on the bar opens the / menu above the bar', (p.evaluate(BOX, '.h-slash:not([hidden])') or {'bottom': 1e9})['bottom'] <= p.evaluate(BOX, '.h-kbbar')['top'] + 1)
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    check('closing that menu unused leaves no "/" behind', p.evaluate("document.querySelector('.ProseMirror.h-editor').textContent") == before)
    open_slash(p)
    top = p.evaluate(TOPBAR)
    m = p.evaluate(BOX, '.h-slash:not([hidden])')
    check('slash menu ends above the keyboard, clear of the strip a browser puts on top of it', m and m['bottom'] <= 464 - 28 - 7, m)
    check('slash menu starts below the top bar', m and m['top'] >= top, (m, top))
    check('slash menu shows at least three rows', m and m['h'] >= 130, m)
    for _ in range(9): p.keyboard.press('ArrowDown')
    p.wait_for_timeout(80)
    row = p.evaluate(BOX, '.h-slash:not([hidden]) [aria-selected="true"]')
    m = p.evaluate(BOX, '.h-slash:not([hidden])')
    check('the highlighted row is inside the menu and above the keyboard', row and m and row['top'] >= m['top'] - 1 and row['bottom'] <= min(m['bottom'], 464) + 1, (row, m))
    # The keyboard closing while the menu is open: it grows back to its full height
    p.evaluate('__keyboard(0)'); p.wait_for_timeout(100)
    m2 = p.evaluate(BOX, '.h-slash:not([hidden])')
    check('the open menu follows when the keyboard goes away', m2 and m2['h'] >= m['h'], (m, m2))
    p.keyboard.press('Escape'); p.keyboard.press('Backspace'); p.keyboard.press('Backspace')
    p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(100)
    check('status bar is back once editing ends', p.evaluate(STATUS_SHOWN))
    check('and the root says the keyboard is closed', p.evaluate("document.documentElement.dataset.keyboard") is None)
    # Little room on either side of the caret: on a phone the menu takes the whole visible area
    # (under the top bar to just above the keyboard), not a sliver beside the line
    p.keyboard.press('Escape'); p.keyboard.press('Backspace'); p.keyboard.press('Backspace')
    p.evaluate('__keyboard(0)'); p.wait_for_timeout(100)
    line = p.evaluate(CARET_ABOVE, 400)
    p.evaluate('__keyboard(420)'); p.wait_for_timeout(100)
    open_slash(p)
    top = p.evaluate(TOPBAR)
    m = p.evaluate(BOX, '.h-slash:not([hidden])')
    visible = 844 - 420
    # The format bar sits on the keyboard, so the menu ends above it
    bar_h = (p.evaluate(BOX, '.h-kbbar') or {'h': 0})['h']
    check('cramped: the slash menu fills from under the top bar to above the format bar', m and m['top'] <= top + 12 and m['bottom'] >= visible - bar_h - 48 and m['bottom'] <= visible - max(28, bar_h) - 7, (m, top, line, bar_h))
    p.keyboard.press('Escape'); p.keyboard.press('Backspace'); p.keyboard.press('Backspace')
    p.evaluate("document.activeElement.blur()"); p.evaluate('__keyboard(0)'); p.wait_for_timeout(150)

    # Keyboard closed with the menu open: a tap outside closes it. On the top bar it only closes it,
    # never opening a second menu over it; in the note it closes it and moves the caret
    def slash_open(): return p.evaluate(BOX, '.h-slash:not([hidden])') is not None
    p.evaluate(CARET_ABOVE, 400); open_slash(p); p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(150)
    check('the slash menu stays open when the keyboard closes', slash_open())
    p.locator('.h-topbar button[aria-label="Note actions"]').tap(); p.wait_for_timeout(300)
    check('a tap on the top bar closes the slash menu', not slash_open())
    check('and opens no other menu over it', p.locator('.h-menu.has-search').count() == 0)
    p.evaluate(CARET_ABOVE, 400); open_slash(p)
    check('the slash menu opens again', slash_open())
    # The menu fills the screen here, so the note shows only in the gap under it
    m = p.evaluate(BOX, '.h-slash:not([hidden])')
    p.touchscreen.tap(195, (m['bottom'] + 844) / 2); p.wait_for_timeout(300)
    check('a tap in the note closes it too', not slash_open())
    p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(100)

    # A searchable menu (the note's ... menu): a tap doesn't focus its field, so no keyboard pops over it.
    # Tapping the field brings the keyboard, and the menu shortens to end above it
    p.locator('.h-topbar button[aria-label="Note actions"]').tap(); p.wait_for_selector('.h-menu.has-search'); p.wait_for_timeout(200)
    check('a tap on Note actions leaves its search field unfocused', not p.evaluate("document.activeElement?.matches('.h-menu-search input')"))
    p.locator('.h-menu-search input').tap()
    p.evaluate('__keyboard(380)'); p.wait_for_timeout(200)
    m = p.evaluate(BOX, '.h-menu.has-search')
    check('with its field focused, the menu ends above the keyboard', m and m['bottom'] <= 464 - 7, m)
    p.evaluate('__keyboard(0)'); p.wait_for_timeout(200)
    m2 = p.evaluate(BOX, '.h-menu.has-search')
    check('and grows back when the keyboard goes', m2 and m2['bottom'] > m['bottom'] + 40, (m, m2))
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    # One menu at a time: a menu opening any way (here a click with no press, like a shortcut) closes the slash menu
    p.evaluate(CARET_ABOVE, 400); open_slash(p)
    p.evaluate("document.querySelector('.h-topbar button[aria-label=\"Note actions\"]').click()"); p.wait_for_timeout(300)
    check('opening another menu closes the slash menu', p.evaluate(BOX, '.h-slash:not([hidden])') is None and p.locator('.h-menu.has-search').count() == 1)
    # On a phone the note's menu folds its rare rows (exports, slides, reveal) under "More actions", and shows no shortcuts
    labels = p.locator('.h-menu.has-search .h-menu-label').all_text_contents()
    check('phone: exports and Reveal wait under More actions', 'More actions' in labels and not any(l.startswith('Export') or l.startswith('Show ') or l == 'Reveal in sidebar' for l in labels) and labels[-1] == 'Delete note', labels)
    check('phone: no keyboard shortcuts in menus', p.locator('.h-menu.has-search .h-menu-keys:visible').count() == 0)
    p.locator('.h-menu.has-search .h-menu-item', has_text='More actions').tap(); p.wait_for_timeout(200)
    labels = p.locator('.h-menu.has-search .h-menu-label').all_text_contents()
    check('More actions opens them in place', p.locator('.h-menu.has-search').count() == 1 and 'Export as PDF' in labels and 'More actions' not in labels, labels)
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    p.evaluate("document.activeElement?.blur()")
    check('no page errors (laid over)', not errors, errors)
    ctx.close()

    # 2. The window itself shrinks for the keyboard: 400 tall in all
    ctx, p, errors = phone(b, 400)
    p.evaluate(CARET_ABOVE, 400)
    open_slash(p)
    top = p.evaluate(TOPBAR)
    m = p.evaluate(BOX, '.h-slash:not([hidden])')
    check('short window: slash menu fits between the top bar and the bottom', m and m['top'] >= top and m['bottom'] <= 400 - 7, (m, top))
    check('short window: status bar steps aside while writing', not p.evaluate(STATUS_SHOWN))
    check('no page errors (short window)', not errors, errors)
    ctx.close()

    # 3. On a desktop with a mouse nothing changes: the status bar stays while writing
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(300)
    p.evaluate(CARET_ABOVE, 600)
    check('desktop: status bar stays while writing', p.evaluate(STATUS_SHOWN))
    check('desktop: no keyboard on the root', p.evaluate("document.documentElement.dataset.keyboard") is None)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
