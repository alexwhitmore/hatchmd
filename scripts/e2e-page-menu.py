"""The note's ⋯ menu: search it, shortcuts, duplicate, move, the facts under it, and locking a note.

Usage: python3 scripts/e2e-page-menu.py <url> [screenshot dir]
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

MENU = '.h-menu[aria-label="Note actions"]'
labels = lambda p: p.locator(f'{MENU} .h-menu-label').all_text_contents()

def open_menu(p):
    p.locator('button[aria-label="Note actions"]').click()
    p.wait_for_selector(MENU)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    start = p.evaluate('__hatch.state.activePath')

    # -- search --------------------------------------------------------------------------
    open_menu(p)
    check('the search field has focus', p.evaluate("document.activeElement?.closest('.h-menu-search') != null"))
    every = labels(p)
    check('the usual actions are there', all(x in every for x in ['Copy as Markdown', 'Duplicate', 'Move to', 'Delete note']), str(every))
    check('a shortcut shows beside its action', p.locator(f'{MENU} .h-menu-item:has-text("Reveal in sidebar") .h-menu-keys').count() == 1)
    check('when it was edited, and how long it is', 'Edited' in p.locator(f'{MENU} .h-menu-footer').inner_text() and 'word' in p.locator(f'{MENU} .h-menu-footer').inner_text())
    if SHOTS: p.screenshot(path=f'{SHOTS}/page-menu-light.png', clip={'x': 880, 'y': 0, 'width': 400, 'height': 620})
    p.keyboard.type('exp')
    check('typing narrows the list', labels(p) == ['Export as Word', 'Export as PDF'], str(labels(p)))
    check('separators go while searching', p.locator(f'{MENU} .h-menu-sep').count() == 0)
    check('the first match is lit', p.locator(f'{MENU} .h-menu-item.first-match').inner_text().startswith('Export as Word'))
    p.keyboard.press('Control+a'); p.keyboard.type('folder')
    check('keywords find an action by another name', 'Move to' in labels(p), str(labels(p)))
    p.keyboard.press('Control+a'); p.keyboard.type('zzzz')
    check('no match says so', p.locator(f'{MENU} .h-menu-empty').inner_text() == 'Nothing matches')
    p.keyboard.press('Control+a'); p.keyboard.press('Backspace')
    p.keyboard.press('ArrowDown')
    check('arrow down moves into the rows', p.evaluate("document.activeElement?.getAttribute('role')") in ('menuitem', 'menuitemcheckbox'))
    p.keyboard.press('ArrowUp')
    check('arrow up from the first row goes back to search', p.evaluate("document.activeElement?.tagName") == 'INPUT')
    p.keyboard.press('Escape')
    check('Escape closes it and focus goes back to the button', p.locator(MENU).count() == 0 and p.evaluate("document.activeElement?.getAttribute('aria-label')") == 'Note actions')

    # -- duplicate with Enter ------------------------------------------------------------
    open_menu(p)
    p.keyboard.type('dup')
    p.keyboard.press('Enter')
    p.wait_for_function(f"__hatch.state.activePath !== {start!r}")
    copy = p.evaluate('__hatch.state.activePath')
    check('Enter runs the first match: the note is duplicated and opened', copy.endswith(' copy.md'), copy)
    p.wait_for_timeout(300)
    same = p.evaluate(f"Promise.all([__hatch.state.vault.read({start!r}), __hatch.state.vault.read({copy!r})]).then(([a, b]) => a === b)")
    check('the copy has the same text', same)

    # -- lock ----------------------------------------------------------------------------
    open_menu(p)
    p.keyboard.type('lock')
    p.keyboard.press('Enter')
    row = p.locator(f'{MENU} [role="menuitemcheckbox"]')
    p.wait_for_function("document.querySelector('[role=menuitemcheckbox]')?.getAttribute('aria-checked') === 'true'")
    check('Lock page is a switch, and the menu stays open to show it on', row.get_attribute('aria-checked') == 'true' and p.locator(MENU).count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/page-lock-light.png', clip={'x': 680, 'y': 0, 'width': 600, 'height': 220})
    p.keyboard.press('Escape')
    check('the top bar says it is locked', p.locator('.h-locked').is_visible())
    check('without a message popping up', p.locator('.h-toast').count() == 0, p.evaluate("[...document.querySelectorAll('.h-toast')].map(t => t.innerText).join(' | ')"))
    check('the editor takes no typing', p.evaluate("document.querySelector('.h-editor').getAttribute('contenteditable')") == 'false')
    before = p.evaluate("document.querySelector('.h-editor').innerText")
    p.locator('.h-editor p').first.click()
    p.evaluate("window.__nudged = false; new MutationObserver(() => { if (document.querySelector('.h-locked.nudge')) window.__nudged = true }).observe(document.querySelector('.h-locked'), { attributes: true })")
    p.keyboard.type('nope')
    p.wait_for_timeout(100)
    check('typing blinks the Locked button', p.evaluate("window.__nudged"))
    p.wait_for_timeout(200)
    check('typing changes nothing', p.evaluate("document.querySelector('.h-editor').innerText") == before)
    p.wait_for_timeout(1200)
    text = p.evaluate(f"__hatch.state.vault.read({copy!r})")
    check('the note keeps locked: true in its properties', 'locked: true' in text, text[:120])
    check('locked does not show as a property', p.locator('.h-prop-key', has_text='locked').count() == 0)
    p.reload()
    p.wait_for_selector('.h-editor h1')
    check('still locked after a reload', p.locator('.h-locked').is_visible() and p.evaluate("document.querySelector('.h-editor').getAttribute('contenteditable')") == 'false')
    p.locator('.h-locked').click()
    p.wait_for_function("document.querySelector('.h-editor').getAttribute('contenteditable') === 'true'")
    check('pressing Locked unlocks it', p.locator('.h-locked').count() == 0)
    check('quietly', p.locator('.h-toast').count() == 0)
    p.wait_for_timeout(1200)
    check('and takes locked out of the note', 'locked' not in p.evaluate(f"__hatch.state.vault.read({copy!r})"))

    # -- dark ----------------------------------------------------------------------------
    if SHOTS:
        p.evaluate("__hatch.toggleDark()")
        open_menu(p)
        p.screenshot(path=f'{SHOTS}/page-menu-dark.png', clip={'x': 880, 'y': 0, 'width': 400, 'height': 620})
        p.keyboard.press('Escape')
        p.evaluate("__hatch.toggleDark()")

    # -- delete: at once, with Undo --------------------------------------------------------
    p.evaluate(f"__hatch.open({copy!r})")
    p.wait_for_selector('.h-editor h1')
    open_menu(p)
    p.locator(f'{MENU} [role=menuitem]', has_text='Delete note').click()
    p.wait_for_function(f"!__hatch.state.vault.get({copy!r})")
    check('Delete note deletes it without asking', p.locator('dialog.h-confirm').count() == 0)
    toast = p.locator('.h-toast', has_text='Deleted')
    check('and says so, with Undo', toast.count() == 1 and toast.locator('.h-toast-action', has_text='Undo').count() == 1, p.evaluate("[...document.querySelectorAll('.h-toast')].map(t => t.innerText).join(' | ')"))
    toast.locator('.h-toast-action').click()
    p.wait_for_function(f"!!__hatch.state.vault.get({copy!r})")
    check('Undo brings it back and opens it', p.evaluate("__hatch.state.activePath") == copy)

    check('no page errors', not errors, '; '.join(errors))

    # Pressing a menu's own button again closes the menu, on a phone and a desktop:
    # the press outside closes it, and the click that follows must not open it again.
    # A file's ... in the sidebar: the button Alex hit on his phone (the note's own
    # menu is too tall to leave its button uncovered)
    MENU_OPEN = "() => [...document.querySelectorAll('.h-menu[role=menu]')].some((m) => m.getBoundingClientRect().height > 0)"
    for name, opts in (('phone', {'viewport': {'width': 390, 'height': 844}, 'is_mobile': True, 'has_touch': True}), ('desktop', {'viewport': {'width': 1280, 'height': 800}})):
        c2 = b.new_context(**opts)
        q = c2.new_page()
        q.goto(url); q.wait_for_selector('.h-editor h1'); q.wait_for_timeout(300)
        press = (lambda loc: loc.tap()) if name == 'phone' else (lambda loc: loc.click())
        if name == 'phone':
            q.locator('.h-sidebar-toggle').first.tap(); q.wait_for_timeout(400)
        row = q.locator('.h-tree-row', has_text='Welcome').first
        if name == 'desktop': row.hover()
        more = row.locator('.h-tree-more')
        press(more); q.wait_for_timeout(250)
        check(f'{name}: a file row\'s ... opens its menu', q.evaluate(MENU_OPEN))
        check(f'{name}: and the ... shows as pressed while open', more.get_attribute('aria-expanded') == 'true')
        press(more); q.wait_for_timeout(400)
        check(f'{name}: pressing the ... again closes it', not q.evaluate(MENU_OPEN))
        check(f'{name}: and it no longer shows as pressed', more.get_attribute('aria-expanded') is None)
        c2.close()
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
