"""Settings, Features: Notes only takes whole areas out of Hatch (menus, commands, panels, settings pages), Everything brings them back, and the vault never changes.

Usage: python3 scripts/e2e-features.py <url> [screenshot dir]
"""
import sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
CANVAS = 'Projects/Cabin board.canvas'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=8):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(150)
    return False

def commands(p, query):
    """The titles the command list shows for a query"""
    p.evaluate(f"__hatch.openPalette('>{query}')")
    p.wait_for_selector('dialog.h-palette[open]')
    p.wait_for_timeout(150)
    titles = p.evaluate("[...document.querySelectorAll('dialog.h-palette[open] [role=option] .h-palette-title')].map(e => e.textContent)")
    p.keyboard.press('Escape')
    return titles

def new_menu(p):
    """The labels of the sidebar's New menu"""
    p.click('.h-tree-add')
    p.wait_for_selector('.h-menu [role=menuitem]')
    labels = p.evaluate("[...document.querySelectorAll('.h-menu [role=menuitem]')].map(e => e.textContent.trim())")
    p.keyboard.press('Escape')
    return labels

def tabs(p):
    return p.evaluate("[...document.querySelectorAll('.h-settings-nav [role=tab]')].map(e => e.textContent.trim())")

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(BASE + '/?e2e')
    p.wait_for_selector('.h-editor h1')
    canvas_before = p.evaluate(f"__hatch.state.vault.read({CANVAS!r})")

    # Everything is on to start
    p.evaluate("__hatch.openSettings('features')")
    p.wait_for_selector('.h-features-list')
    switches = '.h-features-list [role=switch]'
    check('six features, each with a switch', p.locator(switches).count() == 6, p.locator(switches).count())
    check('all on to start', p.evaluate(f"[...document.querySelectorAll('{switches}')].every(s => s.getAttribute('aria-checked') === 'true')"))
    check('Everything is picked', p.locator('[role=radio][aria-checked=true]', has_text='Everything').count() == 1)
    check('AI and Publish are in the settings list', 'AI' in tabs(p) and 'Publish' in tabs(p), tabs(p))
    if SHOTS: p.screenshot(path=f'{SHOTS}/features-everything.png')

    # Notes only
    p.locator('[role=radio]', has_text='Notes only').click()
    check('Notes only turns every switch off', wait_true(p, f"[...document.querySelectorAll('{switches}')].every(s => s.getAttribute('aria-checked') === 'false')"))
    check('it is kept on this device', sorted(p.evaluate("JSON.parse(localStorage.getItem('hatch:features:off') ?? '[]')")) == sorted(['ai', 'sessions', 'publish', 'slides', 'canvas', 'collections']))
    check('AI and Publish leave the settings list', 'AI' not in tabs(p) and 'Publish' not in tabs(p), tabs(p))
    check('Features stays in the list', 'Features' in tabs(p))
    if SHOTS: p.screenshot(path=f'{SHOTS}/features-notes-only.png')
    p.evaluate("__hatch.openSettings('plugins')")
    p.wait_for_selector('.h-plugin-list')
    plugin_names = p.evaluate("[...document.querySelectorAll('.h-plugin-name')].map(e => e.textContent.trim())")
    check('their plugins leave the Plugins page', not any(n.startswith(('AI', 'Slides', 'Site')) for n in plugin_names), plugin_names)
    p.evaluate("__hatch.closeSettings()")

    # Commands, menus and buttons are gone, not greyed out
    gone = ['Open chat', 'New canvas', 'New collection', 'Present as slides', 'Turn into slides', 'Publish this vault as a site', 'Bring in form responses and applications', 'Open agent sessions']
    shown = [t for q in ['chat', 'canvas', 'collection', 'slides', 'publish', 'responses', 'agent sessions'] for t in commands(p, q)]
    check('their commands are gone', not [g for g in gone if g in shown], shown)
    check('New note is still a command', 'New note' in commands(p, 'new note'))
    menu = new_menu(p)
    check('the New menu has no canvas or collection', not any('canvas' in m or 'collection' in m for m in menu) and any('note' in m for m in menu), menu)
    check('no Sites button', p.locator('.h-sites-btn').count() == 0)
    check('no Agent sessions row', p.locator('.h-side-item', has_text='Agent sessions').count() == 0)
    p.keyboard.press('Control+j')
    p.wait_for_timeout(300)
    check('Ctrl+J opens no chat', p.evaluate("__hatch.state.panel") != 'ai:chat' and p.locator('.h-chat-input').count() == 0)

    # The / menu leaves out Collection
    p.evaluate("__hatch.open('Welcome.md')")
    p.wait_for_selector('.h-editor h1')
    p.evaluate("(() => { const v = __hatch.editor.view; const end = v.state.doc.content.size; v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(end)))) })()")
    p.keyboard.press('Enter')
    p.keyboard.type('/collection')
    p.wait_for_timeout(300)
    slash = p.evaluate("[...document.querySelectorAll('.h-slash:not([hidden]):not(.hb-suggest) .h-slash-title')].map(e => e.textContent)")
    check('the / menu has no Collection', 'Collection' not in slash, slash)
    p.keyboard.press('Escape')

    # A canvas file opens on a page that says it's off, and one press brings it back
    p.evaluate(f"__hatch.open({CANVAS!r})")
    check('a canvas opens on the off page', wait_true(p, "document.querySelector('.h-feature-off h1')?.textContent === 'Canvas is turned off'"), p.evaluate("document.querySelector('#h-main')?.innerText"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/features-canvas-off.png')
    check('the canvas file is untouched', p.evaluate(f"__hatch.state.vault.read({CANVAS!r})") == canvas_before)

    # Kept across a reload
    p.reload()
    p.wait_for_selector('.h-feature-off')
    # A panel of a feature that's off never comes back: not from this device's memory, not from a link
    p.evaluate("localStorage.setItem('hatch:panel', JSON.stringify('ai:chat'))")
    p.goto(BASE + '/Welcome?e2e&panel=chat')
    p.wait_for_function("window.__hatch?.state.ready")
    p.wait_for_timeout(300)
    check('a link to the chat opens without it', p.evaluate("__hatch.state.panel") is None and p.locator('.h-rightpanel').count() == 0, p.evaluate("__hatch.state.panel"))
    check('the chat kept on this device is forgotten', p.evaluate("localStorage.getItem('hatch:panel')") in (None, 'null'), p.evaluate("localStorage.getItem('hatch:panel')"))
    p.evaluate(f"__hatch.open({CANVAS!r})")
    p.wait_for_selector('.h-feature-off')
    p.evaluate("__hatch.openSettings('features')")
    p.wait_for_selector('.h-features-list')
    check('the choice is kept across a reload', p.locator('[role=radio][aria-checked=true]', has_text='Notes only').count() == 1)
    p.evaluate("__hatch.closeSettings()")
    p.click('.h-feature-off .h-btn.primary')
    check('Turn it on opens the canvas', wait_true(p, "!!document.querySelector('.h-canvas') && !document.querySelector('.h-feature-off')"))
    p.evaluate("__hatch.openSettings('features')")
    p.wait_for_selector('.h-features-list')
    check('a mix shows as Your mix', p.locator('[role=radio][aria-checked=true]', has_text='Your mix').count() == 1)

    # Everything brings it all back
    p.locator('[role=radio]', has_text='Everything').click()
    check('Everything turns every switch on', wait_true(p, f"[...document.querySelectorAll('{switches}')].every(s => s.getAttribute('aria-checked') === 'true')"))
    check('Your mix is gone again', p.locator('[role=radio]', has_text='Your mix').count() == 0)
    p.evaluate("__hatch.closeSettings()")
    check('the chat command is back', 'Open chat' in commands(p, 'chat'))
    check('the Sites button is back', p.locator('.h-sites-btn').count() == 1)
    check('New canvas is back in the New menu', any('canvas' in m for m in new_menu(p)))

    # Dark theme and a phone
    p.evaluate("__hatch.openSettings('features')")
    p.wait_for_selector('.h-features-list')
    p.evaluate("__hatch.toggleDark()")
    p.wait_for_timeout(200)
    if SHOTS: p.screenshot(path=f'{SHOTS}/features-dark.png')
    p.set_viewport_size({'width': 390, 'height': 800})
    p.wait_for_timeout(200)
    check('no sideways scroll on a phone', p.evaluate("document.querySelector('.h-settings-body').scrollWidth <= document.querySelector('.h-settings-body').clientWidth + 1"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/features-phone.png')
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nall passed')
