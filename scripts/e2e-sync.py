"""Sync between two devices through the real server and UI.

Needs the server on :8787 and an app build pointed at it.
Usage: python3 scripts/e2e-sync.py <url> [screenshot-dir]
"""
import sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

disk = lambda p, path: p.evaluate('p => __hatch.state.vault.fs.readText(p).catch(() => null)', path)
email = f'sync{int(time.time())}@example.com'

def sign(p, up):
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_selector('.h-signin')
    if up:
        p.get_by_role('button', name='New here? Create an account').click()
        p.get_by_label('Name').fill('Alex')
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill('correct horse battery')
    p.get_by_role('button', name='Create account' if up else 'Sign in', exact=True).click()
    p.wait_for_selector('text=Sync this vault')

def wait_for(p, js, timeout=8000):
    end = time.time() + timeout / 1000
    while time.time() < end:
        if p.evaluate(js): return True
        p.wait_for_timeout(150)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    pages = []
    for w in (1280, 1280):
        ctx = b.new_context(viewport={'width': w, 'height': 800})
        p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(300)
        pages.append(p)
    a, c = pages

    # Device A: sign up, upload the vault
    sign(a, True)
    a.get_by_role('button', name='Set up sync').click()
    a.get_by_role('button', name='New remote vault').click()
    check('encryption is on by default', a.get_by_role('switch', name='End-to-end encryption').get_attribute('aria-checked') == 'true')
    a.get_by_label('Passphrase', exact=True).fill('short')
    a.get_by_label('Type it again').fill('short')
    a.get_by_role('button', name='Create and sync').click()
    check('rejects a short passphrase', 'at least 8' in a.inner_text('.h-passphrase'))
    a.get_by_label('Passphrase', exact=True).fill('river stone lantern')
    a.get_by_label('Type it again').fill('river stone lantern')
    a.get_by_role('button', name='Create and sync').click()
    check('A links and syncs', wait_for(a, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 15000), a.evaluate('JSON.stringify(__hatch.state.cloud)'))
    check('vault is encrypted', a.evaluate('__hatch.state.cloud.remote.encrypted') is True)
    if SHOTS: a.screenshot(path=f'{SHOTS}/13-sync-settings.png')

    # Device B: sign in, pick the same remote vault
    sign(c, False)
    c.get_by_role('button', name='Set up sync').click()
    c.wait_for_selector('.h-sync-choice >> nth=1')
    check('second device lists the existing vault first', 'Matches this vault' in c.locator('.h-sync-choice').nth(0).inner_text())
    check('focus moves to the first choice', c.evaluate("document.activeElement.classList.contains('h-sync-choice')"))
    if SHOTS: c.screenshot(path=f'{SHOTS}/14-sync-choose.png')
    c.locator('.h-sync-choice').nth(0).click()
    c.get_by_label('Passphrase for').fill('wrong passphrase')
    c.get_by_role('button', name='Unlock and sync').click()
    c.wait_for_selector('.h-form-error')
    check('wrong passphrase is refused', 'Wrong passphrase' in c.inner_text('.h-form-error'))
    c.get_by_label('Passphrase for').fill('river stone lantern')
    c.get_by_role('button', name='Unlock and sync').click()
    check('B links and syncs', wait_for(c, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 15000), c.evaluate('JSON.stringify(__hatch.state.cloud)'))
    for p in pages: p.keyboard.press('Escape')

    # A edits a note; B gets it
    a.evaluate("__hatch.open('Obsidian.md')"); a.wait_for_timeout(300)
    a.click('.h-editor h1'); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Written on device A')
    a.wait_for_timeout(600)
    a.evaluate('__hatch.syncNow()'); a.wait_for_timeout(500)
    c.evaluate("__hatch.open('Obsidian.md')"); c.wait_for_timeout(300)
    c.evaluate('__hatch.syncNow()')
    check('edit arrives on B', wait_for(c, "document.querySelector('.h-editor').innerText.includes('Written on device A')"), disk(c, 'Obsidian.md'))

    # Both edit the same note at once, B outside the editor (with both in the editor they'd edit live, see e2e-live): both versions kept
    c.evaluate("__hatch.open('Welcome.md')"); c.wait_for_timeout(1500)
    a.click('.h-editor h1'); a.keyboard.press('End'); a.keyboard.type(' A')
    c.evaluate("__hatch.state.vault.read('Obsidian.md').then(t => __hatch.state.vault.write('Obsidian.md', t.replace(/^# Obsidian.*$/m, '# Obsidian B')))")
    a.wait_for_timeout(600); c.wait_for_timeout(600)
    a.evaluate('__hatch.syncNow()'); a.wait_for_timeout(400)
    c.evaluate('__hatch.syncNow()'); c.wait_for_timeout(600)
    conflict = c.evaluate("__hatch.state.vault.allNotes().map(n => n.path).find(p => p.includes('(conflict'))")
    check('simultaneous edits keep both', bool(conflict) and '# Obsidian B' in (disk(c, 'Obsidian.md') or ''), conflict)
    check('conflict copy shows in the tree', bool(conflict) and c.locator('.h-tree').inner_text().count('conflict') >= 1)

    # New note on B shows in A's tree
    c.evaluate("async () => { await __hatch.state.vault.create('', 'From phone', '# From phone\\n') }")
    c.evaluate('__hatch.syncNow()'); c.wait_for_timeout(500)
    a.evaluate('__hatch.syncNow()')
    # The upload from B may still be landing: sync both again until A has it
    end = time.time() + 15
    while time.time() < end and not a.evaluate("!!__hatch.state.vault.get('From phone.md')"):
        c.evaluate('__hatch.syncNow()'); a.evaluate('__hatch.syncNow()'); a.wait_for_timeout(300)
    check('new note appears on A', a.evaluate("!!__hatch.state.vault.get('From phone.md')"), a.evaluate("JSON.stringify([__hatch.state.cloud, __hatch.state.vault.allNotes().map(n => n.path)])"))
    check('account chip says synced', 'Synced' in a.locator('.h-account-btn').inner_text())
    if SHOTS: a.screenshot(path=f'{SHOTS}/15-synced-note.png')

    check('no page errors', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
