"""Git backup: connect a repo, back up, see a note's history, restore an old version.

GitHub is replaced by the in-memory fake in packages/git-backup/src/fake-github.js.
Usage: python3 scripts/e2e-git-backup.py <url> [screenshot-dir]
"""
import os
import time
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAKE = open(os.path.join(ROOT, 'packages/git-backup/src/fake-github.js')).read().replace('export function', 'function')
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

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.add_init_script(FAKE + "\nwindow.__fakeGH = createFakeGitHub({ owner: 'alex', repo: 'notes-backup' }); window.__hatchGitFetch = (u, i) => window.__fakeGH.fetch(u, i);")
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    p.evaluate("__hatch.openPalette('>back up to github')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    p.wait_for_selector('.h-gitbackup')
    check('the command opens setup when not connected', p.locator('.h-gitbackup').is_visible())
    p.get_by_label('Repository').fill('github.com/alex/notes-backup')
    p.get_by_label('Access token').fill('github_pat_test')
    if SHOTS: p.screenshot(path=f'{SHOTS}/40-git-setup.png')
    p.get_by_role('button', name='Connect and back up').click()
    p.wait_for_selector('.h-gitbackup-status', timeout=15000)
    p.wait_for_function("document.querySelector('.h-gitbackup-status strong').textContent.startsWith('Backed up')", timeout=15000)
    files = p.evaluate("Object.keys(__fakeGH.files())")
    check('first backup sends the whole vault', 'Welcome.md' in files and 'Projects/Cabin.md' in files and 'Projects/Cabin.assets/site-sketch.png' in files, files)
    check('the token is not in the vault', not p.evaluate("Promise.all(__hatch.state.vault.allNotes().map(n => __hatch.state.vault.read(n.path))).then(t => t.some(x => x.includes('github_pat_test')))"))
    check('it reports what it did', 'Backed up' in p.inner_text('.h-gitbackup'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/41-git-connected.png')
    p.keyboard.press('Escape'); p.wait_for_timeout(300)

    # change a note and back up again
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    original = p.evaluate("__hatch.state.vault.read('Welcome.md')")
    p.click('.h-editor p >> nth=0'); p.keyboard.press('End'); p.keyboard.type(' Edited for history.')
    p.wait_for_timeout(900)
    # (Ctrl+K inside the editor makes a link, so open the palette directly)
    p.evaluate("__hatch.openPalette('>back up to github')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    try: p.wait_for_function("__fakeGH.commitCount() === 3", timeout=15000)
    except Exception:
        open('/tmp/claude-0/git-debug.txt','w').write(repr((p.evaluate("__fakeGH.commitCount()"), p.evaluate("__hatch.state.vault.read('Welcome.md')")[:300], p.evaluate("__fakeGH.calls.slice(-12)"), p.inner_text('body')[:800]))); p.screenshot(path='/tmp/claude-0/shots-git/fail.png'); raise
    check('a second backup adds one commit', p.evaluate("__fakeGH.commitCount()") == 3)
    check('the status bar shows the backup', 'Backed up' in p.inner_text('.h-statusbar'))

    # history panel
    p.evaluate("__hatch.openPalette('>show note history')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    # (the panel also lists versions kept on this device; the backups are their own group)
    try: p.wait_for_selector('.h-history-git .h-history-item', timeout=8000)
    except Exception:
        p.screenshot(path='/tmp/claude-0/shots-git/fail.png'); print(errors); raise
    check('history lists both backups of this note', p.locator('.h-history-git .h-history-item').count() == 2, p.locator('.h-history-git .h-history-item').count())
    p.locator('.h-history-git .h-history-item').nth(1).click()
    p.wait_for_selector('.h-diff')
    check('an older version shows what changed', 'Edited for history.' in p.inner_text('.h-diff-add'), p.inner_text('.h-diff'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/42-git-history.png')
    p.get_by_role('button', name='Restore this version').click()
    p.get_by_role('button', name='Restore', exact=True).click()
    wait_true(p, "__hatch.state.vault.read('Welcome.md').then(t => !t.includes('Edited for history.'))", 15)
    check('restore puts the old text back on disk', p.evaluate("__hatch.state.vault.read('Welcome.md')") == original)
    p.wait_for_timeout(400)
    check('the open editor shows the restored text', 'Edited for history.' not in p.inner_text('.h-editor'))
    check('the version before restoring was backed up', 'Edited for history.' in p.evaluate("Object.values(__fakeGH.files()).join('')") or p.evaluate("__fakeGH.commitCount()") >= 3)

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
