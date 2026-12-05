"""Open a note from a collection beside it: edit its properties, read it, open it as a page.

Usage: python3 scripts/e2e-peek.py <url> [screenshot dir]
"""
import json, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

base = sys.argv[1].rstrip('/')
url = base + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

BASE = 'filters:\n  and:\n    - file.inFolder("Wins")\nviews:\n  - type: table\n    name: Table\n    order:\n      - file.name\n      - note.category\n  - type: cards\n    name: Cards\n'
NOTES = {
    'Wins/Cut cloud costs.md': '---\ncategory: Reliability\ndate: 2026-08-17\n---\n# Cut cloud costs\n\nRan a baseline and found the real drivers. See [[Welcome]].\n',
    'Wins/Shipped search.md': '---\ncategory: Product\n---\n# Shipped search\n',
}
PEEK = '.h-peek'

def wait_true(p, js, tries=40):
    for _ in range(tries):
        if p.evaluate(js): return True
        p.wait_for_timeout(100)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1400, 'height': 860})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    writes = ''.join(f".then(() => __hatch.state.vault.fs.writeText({json.dumps(k)}, {json.dumps(v)}))" for k, v in NOTES.items())
    p.evaluate(f"Promise.resolve(){writes}.then(() => __hatch.state.vault.fs.writeText('Wins/Wins.base', {json.dumps(BASE)})).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Wins/Wins.base'))")
    p.wait_for_selector('.h-base-table')

    p.locator('.h-base-name', has_text='Cut cloud costs').click()
    p.wait_for_selector(PEEK)
    check('a row opens beside the table', p.evaluate('__hatch.state.activePath') == 'Wins/Wins.base' and p.locator('.h-base-table').is_visible())
    check('focus goes to its title', p.evaluate("document.activeElement?.classList.contains('h-peek-title')"))
    p.wait_for_selector('.h-peek-body p')
    check('its text shows', 'found the real drivers' in p.locator('.h-peek-body').inner_text())
    check('its properties show', p.locator(f'{PEEK} .h-prop-key', has_text='category').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/peek-light.png')

    p.locator(f'{PEEK} .h-prop', has=p.locator('.h-prop-key', has_text='category')).locator('.h-prop-edit').click()
    p.keyboard.press('Control+a'); p.keyboard.type('Reliability and ops'); p.keyboard.press('Enter')
    check('a property edited here is saved to the note', wait_true(p, "__hatch.state.vault.read('Wins/Cut cloud costs.md').then(t => t.includes('category: Reliability and ops'))"))
    check('and the table shows it', wait_true(p, "document.querySelector('.h-base-table')?.textContent.includes('Reliability and ops')"))

    p.locator('.h-base-name', has_text='Shipped search').click()
    p.wait_for_function("document.querySelector('.h-peek-title')?.textContent.includes('Shipped search')")
    check('another row swaps what it shows', p.locator(PEEK).count() == 1)
    p.wait_for_timeout(300)
    check('an empty note says so', p.locator('.h-peek-empty').count() == 1, p.locator('.h-peek-scroll').inner_html()[-300:])

    p.keyboard.press('Escape')
    p.wait_for_timeout(100)
    check('Escape closes it', p.locator(PEEK).count() == 0)
    check('and focus goes back to the row', p.evaluate("document.activeElement?.textContent") == 'Shipped search', p.evaluate("document.activeElement?.outerHTML.slice(0, 120)"))

    p.locator('.h-base-name', has_text='Cut cloud costs').evaluate("el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))")
    p.wait_for_function("__hatch.state.activePath === 'Wins/Cut cloud costs.md'")
    check('Ctrl-click opens the note in place', p.locator(PEEK).count() == 0)

    p.evaluate("__hatch.open('Wins/Wins.base')")
    p.wait_for_selector('.h-base-table')
    p.locator('.h-base-name', has_text='Cut cloud costs').evaluate('el => el.click()')
    p.wait_for_selector(PEEK)
    p.locator(f'{PEEK} button[aria-label="Open as page"]').click()
    p.wait_for_function("__hatch.state.activePath === 'Wins/Cut cloud costs.md'")
    check('Open as page goes to the note', p.locator(PEEK).count() == 0)

    # -- the same actions without opening it: right-click, the menu key, and the peek's ⋯ ---------
    p.evaluate("__hatch.open('Wins/Wins.base')")
    p.wait_for_selector('.h-base-table')
    p.locator('.h-base-name', has_text='Shipped search').click(button='right')
    p.wait_for_selector('.h-menu:not([hidden])')
    items = p.locator('.h-menu:not([hidden]) [role^=menuitem]').all_inner_texts()
    check('right-click a row for its actions', all(any(x in i for i in items) for x in ['Open beside', 'Open as page', 'Duplicate', 'Move to', 'Lock page', 'Delete note']), str(items))
    p.locator('.h-menu:not([hidden]) [role=menuitem]', has_text='Duplicate').click()
    check('Duplicate makes a copy and stays in the collection', wait_true(p, "!!__hatch.state.vault.get('Wins/Shipped search copy.md')") and p.evaluate("__hatch.state.activePath") == 'Wins/Wins.base')
    p.locator('.h-base-name', has_text='Shipped search copy').wait_for()
    p.locator('.h-base-name', has_text='Shipped search copy').focus()
    p.keyboard.press('Shift+F10')
    p.wait_for_selector('.h-menu:not([hidden])')
    check('the menu key opens it too', p.locator('.h-menu:not([hidden]) [role=menuitem]', has_text='Delete note').count() == 1)
    p.locator('.h-menu:not([hidden]) [role=menuitem]', has_text='Delete note').click()
    check('Delete from there removes it', wait_true(p, "!__hatch.state.vault.get('Wins/Shipped search copy.md')"))
    p.locator('.h-base-name', has_text='Cut cloud costs').evaluate('el => el.click()')
    p.wait_for_selector(PEEK)
    p.locator(f'{PEEK} button[aria-label="Note actions"]').click()
    check('the peek has the same actions in its ⋯', p.locator('.h-menu:not([hidden]) [role^=menuitem]', has_text='Lock page').count() == 1)
    p.keyboard.press('Escape')
    p.keyboard.press('Escape')

    # A click outside closes it, like a dialog. Another row switches it instead
    p.locator('.h-base-name', has_text='Cut cloud costs').click()
    p.wait_for_selector('.h-peek-body p')
    p.locator('.h-base-name', has_text='Shipped search').click()
    check('another row shows that note in the same panel', wait_true(p, "__hatch.state.peek === 'Wins/Shipped search.md'"))
    p.mouse.click(300, 760)
    check('a click outside closes it', wait_true(p, "!document.querySelector('.h-peek')"))

    # From a link in a note: Option/Alt+click, or Open in peek on the link's toolbar
    p.evaluate("__hatch.state.vault.write('Linker.md', '# Linker\\n\\nSee [[Cut cloud costs]] here.\\n').then(() => __hatch.open('Linker.md'))")
    p.wait_for_selector('.h-editor .h-wikilink')
    p.click('.h-editor .h-wikilink', modifiers=['Alt'])
    check('Option+click on a link opens it beside the note', wait_true(p, "__hatch.state.activePath === 'Linker.md' && (document.querySelector('.h-peek-body')?.innerText ?? '').includes('found the real drivers')"))
    p.keyboard.press('Escape')
    check('Escape closes it', wait_true(p, "!document.querySelector('.h-peek')"))
    p.click('.h-editor .h-wikilink')
    p.click('.h-bubble button[aria-label="Open in peek"]')
    check('Open in peek on the link toolbar does the same', wait_true(p, "!!document.querySelector('.h-peek') && __hatch.state.activePath === 'Linker.md'"))
    p.keyboard.press('Escape')

    p.set_viewport_size({'width': 390, 'height': 800})
    p.evaluate("__hatch.open('Wins/Wins.base')")
    p.wait_for_selector('.h-base-table')
    p.locator('.h-base-name', has_text='Cut cloud costs').evaluate('el => el.click()')
    p.wait_for_selector(PEEK)
    p.wait_for_timeout(400)
    box = p.locator(PEEK).bounding_box()
    check('on a phone it covers the screen', round(box['x']) == 0 and round(box['width']) == 390, str(box))
    if SHOTS: p.screenshot(path=f'{SHOTS}/peek-phone.png')
    p.keyboard.press('Escape')

    if SHOTS:
        p.set_viewport_size({'width': 1400, 'height': 860})
        p.evaluate("__hatch.toggleDark()")
        p.wait_for_timeout(500)
        p.locator('.h-base-name', has_text='Cut cloud costs').click()
        p.wait_for_selector('.h-peek-body p')
        p.wait_for_timeout(300)
        p.screenshot(path=f'{SHOTS}/peek-dark.png')

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
