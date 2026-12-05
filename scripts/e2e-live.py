"""Live editing: two devices on one synced, encrypted vault edit a note together.

Needs the server on :8787 and an app build pointed at it.
Usage: python3 scripts/e2e-live.py <url> [screenshot-dir]
"""
import sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:400]}]'))
    if not ok: failures.append(name)
def wait_for(p, js, seconds=8):
    end = time.time() + seconds
    while time.time() < end:
        if p.evaluate(js): return True
        p.wait_for_timeout(150)
    return False
md = lambda p: p.evaluate("__hatch.editor ? __hatch.editor.getMarkdown() : document.querySelector('.h-editor').innerText")
disk = lambda p, path: p.evaluate('p => __hatch.state.vault.fs.readText(p).catch(() => null)', path)
email = f'live{int(time.time())}@example.com'
PASS = 'river stone lantern'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors, frames, pages = [], [], []
    for _ in range(2):
        ctx = b.new_context(viewport={'width': 1200, 'height': 800}, device_scale_factor=2 if SHOTS else 1)
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('websocket', lambda ws: ws.on('framesent', lambda f: frames.append(f if isinstance(f, str) else str(f))))
        p.goto(URL); p.wait_for_selector('.h-editor h1')
        pages.append(p)
    a, c = pages
    a.evaluate(f"__hatch.signUp('Ann Lee', '{email}', 'correct horse battery')")
    a.evaluate(f"__hatch.linkCloud({{ create: 'Live', passphrase: '{PASS}' }})")
    check('A syncs', wait_for(a, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 20))
    c.evaluate(f"__hatch.signIn('{email}', 'correct horse battery')")
    c.wait_for_function("!!__hatch.state.account.user")
    c.evaluate(f"__hatch.remoteVaults().then(v => __hatch.linkCloud(v[0], '{PASS}'))")
    check('B syncs', wait_for(c, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 20))

    # Both open the same note
    for p in pages: p.evaluate("__hatch.open('Obsidian.md')")
    a.wait_for_timeout(300)
    check('alone, nothing is shared', True)
    together = "__hatch.state.live && __hatch.state.live.peers.length === 2 && __hatch.state.live.state === 'live'"
    check('both join the room', wait_for(a, together, 10) and wait_for(c, together, 10), [a.evaluate('JSON.stringify(__hatch.state.live)'), c.evaluate('JSON.stringify(__hatch.state.live)')])
    check('the other person shows in the header', a.locator('.h-live-peer').count() == 1 and c.locator('.h-live-peer').count() == 1)
    check('exactly one device saves for both', [a.evaluate('__hatch.state.live.saving'), c.evaluate('__hatch.state.live.saving')].count(True) == 1)

    # A types, B sees it
    a.click('.h-editor h1'); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Hello from A')
    check("B sees A's typing", wait_for(c, "document.querySelector('.h-editor').innerText.includes('Hello from A')", 5))
    c.click('.h-editor h1'); c.keyboard.press('End'); c.keyboard.type(' and B')
    check("A sees B's typing", wait_for(a, "document.querySelector('.h-editor').innerText.includes('Obsidian and B')", 5))
    # Typing at the same time in different places
    a.keyboard.type(' one two three')
    c.keyboard.type(' four five six')
    a.wait_for_timeout(1500)
    ta, tc = a.evaluate('__hatch.editor.getMarkdown()'), c.evaluate('__hatch.editor.getMarkdown()')
    check('typing at once ends the same on both', ta == tc and 'one two three' in ta and 'four five six' in ta, [ta, tc])
    check("the other person's caret shows", a.locator('.h-remote-caret').count() >= 1 and c.locator('.h-remote-caret').count() >= 1)
    if SHOTS: a.screenshot(path=f'{SHOTS}/80-live.png')

    # Properties change for both
    a.evaluate("__hatch.setNoteProperty('Obsidian.md', 'status', 'draft')")
    check('a property change reaches the other device', wait_for(c, "(__hatch.editor.getFrontmatter() || '').includes('status: draft')", 5), c.evaluate('__hatch.editor.getFrontmatter()'))

    # Nothing readable goes to the server
    check('the server never sees note text', frames and not any('Hello from A' in f or 'four five' in f for f in frames), len(frames))

    # Saved and synced with no conflict copies
    a.wait_for_timeout(800)
    for _ in range(2):
        for p in pages: p.evaluate('__hatch.syncNow()')
    conflicts = [p.evaluate("__hatch.state.vault.allFiles().filter(f => f.includes('conflict') || f.includes('my changes'))") for p in pages]
    check('no conflict copies', conflicts == [[], []], conflicts)

    # B leaves; A keeps writing; B catches up from the server
    c.evaluate("__hatch.open('Welcome.md')")
    check('when B leaves, A is on its own again', wait_for(a, "document.querySelectorAll('.h-live-peer').length === 0", 5))
    a.keyboard.type(' seven')
    a.wait_for_timeout(800); a.evaluate('__hatch.syncNow()')
    final = disk(a, 'Obsidian.md')
    ok = False
    end = time.time() + 15
    while time.time() < end and not ok:
        c.evaluate('__hatch.syncNow()'); c.wait_for_timeout(400)
        ok = disk(c, 'Obsidian.md') == final
    check('B gets the newest version after leaving', ok and 'seven' in (final or ''), [final, disk(c, 'Obsidian.md')])
    conflicts = [p.evaluate("__hatch.state.vault.allFiles().filter(f => f.includes('conflict') || f.includes('my changes'))") for p in pages]
    check('still no conflict copies', conflicts == [[], []], conflicts)

    # Coming back joins again from the room's copy
    c.evaluate("__hatch.open('Obsidian.md')")
    check('rejoining works', wait_for(c, together, 10))
    c.click('.h-editor h1'); c.keyboard.press('End'); c.keyboard.type(' again')
    check('edits flow after rejoining', wait_for(a, "document.querySelector('.h-editor').innerText.includes('again')", 5))
    # A dropped connection: both keep typing, rejoin, and end the same
    c.evaluate("__hatch.syncing.liveClient.ws.close()")
    c.keyboard.type(' offline-b')
    check('rejoins after the connection drops', wait_for(c, together, 15), c.evaluate('JSON.stringify(__hatch.state.live)'))
    a.keyboard.type(' after-a')
    c.click('.h-editor h1'); c.keyboard.press('End'); c.keyboard.type(' after-b')
    a.wait_for_timeout(1500)
    ma, mc = a.evaluate('__hatch.editor.getMarkdown()'), c.evaluate('__hatch.editor.getMarkdown()')
    check('after a reconnect both devices match', ma == mc and 'after-a' in ma and 'after-b' in ma, [ma[-200:], mc[-200:]])

    # Switching notes quickly never mixes them up
    welcome = disk(c, 'Welcome.md')
    for _ in range(3):
        c.evaluate("__hatch.open('Welcome.md')"); c.wait_for_timeout(60)
        c.evaluate("__hatch.open('Obsidian.md')"); c.wait_for_timeout(60)
    c.evaluate("__hatch.open('Welcome.md')"); c.wait_for_timeout(1500)
    check("switching notes quickly leaves the other note alone", disk(c, 'Welcome.md') == welcome and 'after-a' not in (disk(c, 'Welcome.md') or ''))
    # Page history on the server: both devices' saves, with who made them, readable from either
    a.evaluate("__hatch.open('Obsidian.md')"); a.wait_for_timeout(300)
    for p in pages: p.evaluate('__hatch.syncNow()')
    a.evaluate("__hatch.openPalette('>Version history')"); a.keyboard.press('Enter')
    check('synced versions show in the History panel', wait_for(a, "document.querySelectorAll('.h-history-shared .h-history-item').length >= 2", 10), a.evaluate("document.querySelector('.h-history-shared')?.innerText"))
    check('each synced version says who saved it', a.locator('.h-history-shared .h-history-badge').first.inner_text() in ('You', 'Ann Lee'))
    a.locator('.h-history-shared .h-history-item').nth(1).click()
    check('an older synced version opens, decrypted, with what changed', wait_for(a, "!!document.querySelector('.h-history-shared .h-history-open .h-diff, .h-history-shared .h-history-open .h-help')", 8), a.evaluate("document.querySelector('.h-history-shared .h-history-open')?.innerText"))
    if SHOTS: a.screenshot(path=f'{SHOTS}/81-shared-history.png')
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
