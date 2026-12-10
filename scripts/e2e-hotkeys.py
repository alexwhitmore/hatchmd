"""Settings, Hotkeys: each key is its own keycap the way the system writes it, and a person changes a shortcut by pressing a new one. It works at once everywhere (the keyboard, the palette), clashes and keys the editor or system keep are caught, and Reset puts it back.

Usage: python3 scripts/e2e-hotkeys.py <url> [screenshot dir]
"""
import sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=6):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(100)
    return False

def row(p, title):
    return p.locator('.h-hotkey-row', has=p.locator('.h-hotkey-title', has_text=title)).first

def caps(p, title):
    """The keycaps a command's row shows, with the + between them"""
    return row(p, title).evaluate("r => [...r.querySelectorAll('.h-hotkey-keys .h-keys > *')].map(e => e.textContent)")

def open_hotkeys(p):
    p.evaluate("__hatch.openSettings('hotkeys')")
    p.wait_for_selector('.h-hotkey-row')

overrides = "JSON.stringify(__hatch.state.prefs.hotkeys)"

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor')
    open_hotkeys(p)
    if SHOTS: p.screenshot(path=f'{SHOTS}/hotkeys.png')

    # How keys are written (the browser reports Linux here, so Windows and Linux labels)
    check('one keycap per key, a + between them', caps(p, "Open today's note") == ['Ctrl', '+', 'Shift', '+', 'D'], caps(p, "Open today's note"))
    check('letters are uppercase and modifiers come first', caps(p, 'Add comment') == ['Ctrl', '+', 'Alt', '+', 'M'], caps(p, 'Add comment'))
    packed = p.evaluate("[...document.querySelectorAll('.h-hotkeys kbd')].filter(k => k.textContent.length > 1 && /[,+\\s]/.test(k.textContent) && !/^Page /.test(k.textContent)).map(k => k.textContent)")
    check('no keycap holds more than one key', not packed, packed)
    check('editor keys are listed, one per row', p.locator('.h-hotkey-row.fixed', has_text='Bold').count() == 1 and p.locator('.h-hotkey-row.fixed', has_text='Italic').count() == 1)

    # Record a new shortcut for New note
    btn = row(p, 'New note').locator('.h-hotkey-keys')
    box_before = btn.bounding_box()
    btn.click()
    check('pressing the keys starts recording', 'recording' in (btn.get_attribute('class') or ''))
    p.keyboard.down('Control'); p.keyboard.down('Alt')
    check('held modifiers show as they are pressed', wait_true(p, "document.querySelector('.h-hotkey-keys.recording .h-keys')?.textContent === 'Ctrl+Alt'"), btn.text_content())
    p.keyboard.press('KeyN'); p.keyboard.up('Alt'); p.keyboard.up('Control')
    check('the new shortcut is saved', wait_true(p, f"{overrides} === JSON.stringify({{'app:new': 'Mod-Alt-n'}})"), p.evaluate(overrides))
    check('its row shows it', caps(p, 'New note') == ['Ctrl', '+', 'Alt', '+', 'N'], caps(p, 'New note'))
    check('its row offers Reset', row(p, 'New note').locator('.h-hotkey-reset button').count() == 1)
    box_after = btn.bounding_box()
    check('the keys button keeps its place', abs(box_before['x'] + box_before['width'] - box_after['x'] - box_after['width']) < 1, (box_before, box_after))
    if SHOTS: p.screenshot(path=f'{SHOTS}/hotkeys-changed.png')

    # A key the editor keeps
    btn.click()
    p.keyboard.press('Control+b')
    msg = row(p, 'New note').locator('.h-hotkey-msg')
    check('a key the editor keeps is turned down', msg.count() == 1 and 'bold in notes' in msg.text_content(), msg.all_text_contents())
    check('it keeps recording', 'recording' in (btn.get_attribute('class') or ''))
    p.keyboard.press('Escape')
    check('Escape stops recording', 'recording' not in (btn.get_attribute('class') or ''))
    check('Escape leaves Settings open', p.locator('.h-hotkey-row').count() > 0)
    check('the shortcut is as it was', p.evaluate(overrides) == '{"app:new":"Mod-Alt-n"}', p.evaluate(overrides))

    # A key another command has
    btn.click()
    p.keyboard.press('Control+Shift+g')
    msg = row(p, 'New note').locator('.h-hotkey-msg')
    check('a clash names the other command', msg.count() == 1 and 'Open graph' in msg.text_content(), msg.all_text_contents())
    if SHOTS: p.screenshot(path=f'{SHOTS}/hotkeys-clash.png')
    msg.get_by_role('button', name='Use it here').click()
    check('Use it here moves it', wait_true(p, f"(h => h['app:new'] === 'Mod-Shift-g' && h['graph:open'] === null)({overrides.replace('JSON.stringify', '')})"), p.evaluate(overrides))
    check('the other command shows none', row(p, 'Open graph').locator('.h-hotkey-hint').count() == 1)

    # A key another app takes for the whole system: saved, with a warning
    btn.click()
    p.keyboard.press('Control+Backslash')
    msg = row(p, 'New note').locator('.h-hotkey-msg')
    check('a key 1Password takes is saved', wait_true(p, "__hatch.state.prefs.hotkeys['app:new'] === 'Mod-\\\\'"), p.evaluate(overrides))
    check('with a warning that names 1Password', msg.count() == 1 and '1Password' in msg.text_content(), msg.all_text_contents())
    if SHOTS: p.screenshot(path=f'{SHOTS}/hotkeys-global.png')

    # Backspace takes it away; Reset all puts everything back
    btn.click(); p.keyboard.press('Backspace')
    check('Backspace takes a shortcut away', wait_true(p, "__hatch.state.prefs.hotkeys['app:new'] === null"), p.evaluate(overrides))
    p.get_by_role('button', name='Reset all').click()
    check('Reset all puts every shortcut back', wait_true(p, f"{overrides} === '{{}}'"), p.evaluate(overrides))
    check('Reset all is off with nothing changed', p.get_by_role('button', name='Reset all').is_disabled())

    # A changed shortcut works at once, shows in the palette, and stays after a reload
    btn.click(); p.keyboard.press('Control+Alt+n')
    wait_true(p, "__hatch.state.prefs.hotkeys['app:new'] === 'Mod-Alt-n'")
    p.evaluate("__hatch.closeSettings()")
    p.wait_for_timeout(200)
    before = p.evaluate("__hatch.state.activePath")
    p.locator('.h-editor').first.click()
    p.keyboard.press('Control+Alt+n')
    check('the new shortcut runs the command', wait_true(p, f"__hatch.state.activePath !== {before!r}"), p.evaluate("__hatch.state.activePath"))
    p.evaluate("__hatch.openPalette('>new note')")
    p.wait_for_selector('dialog.h-palette[open] [role=option]')
    keys = p.evaluate("[...document.querySelectorAll('dialog.h-palette[open] [role=option]')].find(o => o.textContent.includes('New note'))?.querySelector('.h-keys')?.textContent")
    check('the palette shows the new shortcut', keys == 'Ctrl+Alt+N', keys)
    p.keyboard.press('Escape')
    p.reload(); p.wait_for_selector('.h-editor')
    check('it stays after a reload', p.evaluate("__hatch.state.prefs.hotkeys['app:new']") == 'Mod-Alt-n')

    # Toggle sidebar (Ctrl+Shift+\\, since 1Password takes Ctrl+\\): from the note, behind Settings, and on a layout where that key types something else
    sidebar = "__hatch.state.sidebarOpen"
    p.locator('.ProseMirror p').first.click()
    was = p.evaluate(sidebar)
    p.keyboard.press('Control+Shift+Backslash')
    check('Ctrl+Shift+\\ toggles the sidebar from inside a note', wait_true(p, f"{sidebar} === {str(not was).lower()}"))
    p.keyboard.press('Control+Shift+Backslash')
    check('and back', wait_true(p, f"{sidebar} === {str(was).lower()}"))
    open_hotkeys(p)
    p.keyboard.press('Control+Shift+Backslash')
    check('it works with Settings open', wait_true(p, f"{sidebar} === {str(not was).lower()}"))
    p.keyboard.press('Control+Shift+Backslash')
    p.evaluate("__hatch.closeSettings()")
    p.evaluate("dispatchEvent(new KeyboardEvent('keydown', { key: '#', code: 'Backslash', ctrlKey: true, shiftKey: true, bubbles: true }))")
    check('it goes by the key, not what it types (a German keyboard types #)', wait_true(p, f"{sidebar} === {str(not was).lower()}"))
    p.evaluate("dispatchEvent(new KeyboardEvent('keydown', { key: '#', code: 'Backslash', ctrlKey: true, shiftKey: true, bubbles: true }))")

    # Search
    open_hotkeys(p)
    p.fill('.h-hotkeys-search input', 'graph')
    titles = p.evaluate("[...document.querySelectorAll('.h-hotkey-row:not(.fixed) .h-hotkey-title')].map(e => e.textContent)")
    check('search narrows the list', titles and all('graph' in t.lower() for t in titles), titles)
    p.fill('.h-hotkeys-search input', '')

    if SHOTS:
        p.emulate_media(color_scheme='dark')
        p.evaluate("__hatch.state.theme.appearance !== 'dark' && __hatch.toggleDark()")
        p.wait_for_timeout(200)
        p.screenshot(path=f'{SHOTS}/hotkeys-dark.png')
        p.evaluate("__hatch.toggleDark()")
    p.evaluate("__hatch.setPrefs({ hotkeys: {} })")
    check('no page errors', not errors, errors)

    # A narrow window with a keyboard: rows fit, nothing hides
    ph = b.new_page(viewport={'width': 390, 'height': 844})
    ph.goto(URL); ph.wait_for_selector('.h-sidebar', state='attached')
    open_hotkeys(ph)
    wide = ph.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    check('nothing scrolls sideways at phone width', not wide)
    if SHOTS: ph.screenshot(path=f'{SHOTS}/hotkeys-phone.png')
    # A touch phone has no keys to set, so Settings leaves Hotkeys out
    tp = b.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    tp.goto(URL); tp.wait_for_selector('.h-sidebar', state='attached')
    tp.evaluate("__hatch.openSettings('hotkeys')"); tp.wait_for_timeout(400)
    check('a touch phone has no Hotkeys page', tp.locator('.h-hotkey-row').count() == 0 and tp.get_by_text('Hotkeys', exact=True).count() == 0)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
