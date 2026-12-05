"""Version history on this device: versions are kept as a note is saved, and can be compared, copied and restored.

Usage: python3 scripts/e2e-history.py <url> [screenshot-dir]
"""
import os
import sys
import time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def wait_true(page, js, seconds):
    """Poll an async check until it's true. (wait_for_function treats a pending promise as true.)"""
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(200)
    raise TimeoutError(js)
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

LOCAL = '.h-history-local .h-history-item'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, permissions=['clipboard-read', 'clipboard-write'])
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    original = p.evaluate("__hatch.state.vault.read('Welcome.md')")

    # the note menu opens the panel, with nothing kept yet
    p.get_by_role('button', name='Note actions').click()
    p.get_by_role('menuitem', name='Version history').click()
    p.wait_for_selector('.h-history-local')
    check('the note menu opens History', p.locator('.h-rightpanel-title').inner_text() == 'History')
    check('a note with no edits has no versions', p.locator(LOCAL).count() == 0 and 'No earlier versions' in p.inner_text('.h-history-local'))
    check('Git backup is offered, not needed', p.get_by_role('button', name='Set up Git backup').is_visible())

    # an edit keeps the text from before it
    p.click('.h-editor p >> nth=0'); p.keyboard.press('End'); p.keyboard.type(' Edited for history.')
    wait_true(p, "__hatch.state.vault.read('Welcome.md').then(t => t.includes('Edited for history.'))", 10)
    p.wait_for_selector(LOCAL, timeout=8000)
    check('the first edit keeps the version before it', p.locator(LOCAL).count() == 1, p.locator(LOCAL).count())
    check('a version shows when and how big', 'Just now' in p.locator(LOCAL).first.inner_text() and 'characters' in p.locator(LOCAL).first.inner_text(), p.locator(LOCAL).first.inner_text())
    p.keyboard.type(' And more.'); p.wait_for_timeout(2500)
    check('typing on does not add versions', p.locator(LOCAL).count() == 1, p.locator(LOCAL).count())

    # compare
    p.locator(LOCAL).first.click()
    p.wait_for_selector('.h-history-local .h-diff')
    check('a chevron shows the row opens, and turns when it does', p.locator(LOCAL).first.locator('.h-history-chevron').count() == 1 and 'matrix' in p.locator(LOCAL).first.locator('.h-history-chevron').evaluate("e => getComputedStyle(e).transform"))
    check('a version shows what changed since', 'Edited for history.' in p.inner_text('.h-history-local .h-diff-add'), p.inner_text('.h-diff'))
    diff = p.locator('.h-history-local .h-diff')
    check('the diff is a named group a screen reader announces', p.get_by_role('group', name='Changes since this version').count() == 1 and diff.get_attribute('tabindex') == '0')
    check('added and removed lines say so in words', 'Added:' in diff.locator('.h-diff-add .h-visually-hidden').first.inner_text())
    check('nothing says versions are temporary when they are not', p.locator('.h-history-temporary').count() == 0)
    if SHOTS: p.screenshot(path=f'{SHOTS}/45-history-local.png')

    # copy
    p.locator('.h-history-local').get_by_role('button', name='Copy').click()
    wait_true(p, "navigator.clipboard.readText().then(t => t.length > 0)", 5)
    check('copy gives that version as Markdown', p.evaluate("navigator.clipboard.readText()") == original)

    # restore
    p.get_by_role('button', name='Restore this version').click()
    p.get_by_role('button', name='Restore', exact=True).click()
    wait_true(p, "__hatch.state.vault.read('Welcome.md').then(t => !t.includes('Edited for history.'))", 10)
    check('restore puts the old text back on disk', p.evaluate("__hatch.state.vault.read('Welcome.md')") == original)
    p.wait_for_timeout(400)
    check('the open editor shows the restored text', 'Edited for history.' not in p.inner_text('.h-editor'))
    wait_true(p, f"document.querySelectorAll('{LOCAL}').length === 2", 8)
    check('the text from before the restore is kept', p.locator(LOCAL).count() == 2)
    p.locator(LOCAL).first.click(); p.wait_for_selector('.h-history-local .h-diff')
    check('and it holds the edit', 'Edited for history. And more.' in p.inner_text('.h-history-local .h-diff-del'), p.inner_text('.h-diff'))
    p.locator('.h-editor').click(); p.keyboard.press('Control+z'); p.wait_for_timeout(900)
    check('undo takes the restore back', 'Edited for history.' in p.inner_text('.h-editor'), p.inner_text('.h-editor')[:200])
    p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(900)

    # the command, and a rename
    p.evaluate("__hatch.togglePanel('history:history')"); p.wait_for_timeout(200)
    check('the panel closes', p.locator('.h-history').count() == 0)
    p.evaluate("__hatch.openPalette('>version history')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    p.wait_for_selector(LOCAL)
    check('the command opens History', p.locator(LOCAL).count() >= 2)
    before = p.locator(LOCAL).count()
    p.evaluate("__hatch.renameNote('Welcome.md', 'Hello again')")
    wait_true(p, "__hatch.state.activePath === 'Hello again.md'", 8)
    p.wait_for_timeout(800)
    check('versions follow a renamed note', p.locator(LOCAL).count() >= before, p.locator(LOCAL).count())

    # a deleted note can come back
    last = p.evaluate("__hatch.state.vault.read('Hello again.md')")
    p.evaluate("__hatch.deleteNote('Hello again.md')")
    p.wait_for_selector('.h-history-deleted .h-history-item', timeout=8000)
    check('a deleted note is listed', 'Hello again' in p.inner_text('.h-history-deleted'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/46-history-deleted.png')
    p.locator('.h-history-deleted .h-history-item').first.click()
    p.get_by_role('button', name='Bring back this note').click()
    wait_true(p, "__hatch.state.vault.read('Hello again.md').then(t => t.length > 0, () => false)", 8)
    check('bringing it back restores its last text', p.evaluate("__hatch.state.vault.read('Hello again.md')") == last)
    wait_true(p, "__hatch.state.activePath === 'Hello again.md'", 5)
    p.wait_for_timeout(500)
    check('it leaves the deleted list', p.locator('.h-history-deleted').count() == 0)

    check('no page errors', not errors, errors)

    # without IndexedDB, versions are kept for the session and the panel says so
    ctx2 = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    ctx2.add_init_script("""(() => {
      const open = IDBFactory.prototype.open
      IDBFactory.prototype.open = function (name, ...rest) {
        if (name === 'hatch-history') throw new DOMException('Blocked for the test', 'SecurityError')
        return open.call(this, name, ...rest)
      }
    })()""")
    q = ctx2.new_page()
    errors2 = []
    q.on('pageerror', lambda e: errors2.append(str(e)))
    q.goto(URL); q.wait_for_selector('.h-editor h1')
    q.evaluate("__hatch.open('Welcome.md')"); q.wait_for_timeout(300)
    q.evaluate("__hatch.togglePanel('history:history')")
    q.wait_for_selector('.h-history-temporary', timeout=8000)
    check('the panel says versions last only until Hatch closes', 'Versions are kept only until you close Hatch on this device' in q.inner_text('.h-history-temporary'))
    q.click('.h-editor p >> nth=0'); q.keyboard.press('End'); q.keyboard.type(' Edited without storage.')
    q.wait_for_selector(LOCAL, timeout=10000)
    check('versions are still kept for the session', q.locator(LOCAL).count() == 1)
    if SHOTS: q.screenshot(path=f'{SHOTS}/47-history-temporary.png')
    check('no page errors without IndexedDB', not errors2, errors2)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
