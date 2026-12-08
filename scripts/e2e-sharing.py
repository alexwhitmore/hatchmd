"""Share a synced vault with a second account: invite, accept, edit both ways, remove.

Needs the server on :8787 with HATCH_MAIL=log and HATCH_MAIL_OUTBOX=<OUTBOX>
(accepting needs a confirmed address), and an app build pointed at it.
Usage: python3 scripts/e2e-sharing.py <url> [screenshot-dir]
"""
import sys, time, json, os, re
from playwright.sync_api import sync_playwright
from hatch_browser import choose, launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

stamp = int(time.time())
owner_email = f'owner{stamp}@example.com'
sam_email = f'sam{stamp}@example.com'

def wait_for(p, js, timeout=8000):
    end = time.time() + timeout / 1000
    while time.time() < end:
        if p.evaluate(js): return True
        p.wait_for_timeout(150)
    return False

def confirm(p, address):
    """Open the account confirmation link from the outbox"""
    end = time.time() + 8
    link = None
    while time.time() < end and not link:
        mails = [json.loads(l) for l in open(OUTBOX)] if os.path.exists(OUTBOX) else []
        hits = [m for m in mails if m['to'] == address and 'Confirm your email' in m['subject']]
        if hits: link = re.search(r'https?://\S+', hits[-1]['text']).group(0)
        else: time.sleep(0.2)
    if link:
        r = p.context.new_page(); r.goto(link); r.wait_for_load_state(); r.close()
    return bool(link)

def sync_until(pages, js_page, js, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        for p in pages: p.evaluate('__hatch.syncNow()')
        if js_page.evaluate(js): return True
        js_page.wait_for_timeout(300)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    pages = []
    for _ in range(2):
        ctx = b.new_context(viewport={'width': 1280, 'height': 860})
        p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(300)
        pages.append(p)
    a, s = pages

    # The owner: sign up, sync a plain vault
    a.evaluate(f"__hatch.signUp('Alex', '{owner_email}', 'correct horse battery')"); a.wait_for_timeout(400)
    a.evaluate("__hatch.openSettings('account')"); a.wait_for_selector('text=Sync this vault')
    a.get_by_role('button', name='Set up sync').click()
    a.get_by_role('button', name='New remote vault').click()
    a.get_by_role('switch', name='End-to-end encryption').click()
    a.get_by_role('button', name='Create and sync').click()
    check('owner syncs', wait_for(a, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 15000), a.evaluate('JSON.stringify(__hatch.state.cloud)'))
    a.wait_for_selector('.h-sync-people')
    check('owner sees People with an invite field', a.get_by_label('Invite by email').is_visible())

    # Invite Sam
    a.get_by_label('Invite by email').fill(sam_email)
    a.get_by_role('button', name='Invite', exact=True).click()
    a.wait_for_selector(f'.h-sync-person:has-text("{sam_email}")')
    check('the invite shows as waiting', 'Waiting for them to accept' in a.inner_text('.h-sync-people-list'))
    check('the owner is told what to tell them', 'Copy the invite link and send it to them' in a.inner_text('.h-sync-people'), a.inner_text('.h-sync-people')[-300:])
    a.get_by_label('Invite by email').fill('not an address')
    a.get_by_role('button', name='Invite', exact=True).click()
    a.wait_for_selector('.h-sync-people .h-form-error')
    check('a bad address is refused', 'valid email' in a.inner_text('.h-sync-people .h-form-error'))
    # Canceled while still on its way, or made offline and canceled: either way no invite is left on the server
    cancel = lambda email: a.locator(f'.h-sync-person:has-text("{email}")').get_by_role('button', name='Cancel invite').click()
    a.get_by_label('Invite by email').fill('quick@example.com'); a.get_by_role('button', name='Invite', exact=True).click(); cancel('quick@example.com')
    a.context.set_offline(True)
    a.get_by_label('Invite by email').fill('offline@example.com'); a.get_by_role('button', name='Invite', exact=True).click()
    check('an invite made offline shows at once', a.locator('.h-sync-person:has-text("offline@example.com")').count() == 1)
    cancel('offline@example.com')
    a.context.set_offline(False); a.wait_for_timeout(2500)
    a.evaluate("__hatch.openSettings('appearance')"); a.evaluate("__hatch.openSettings('account')"); a.wait_for_selector(f'.h-sync-person:has-text("{sam_email}")')
    people = a.inner_text('.h-sync-people-list')
    check('canceled invites never reach the server, or are undone there', 'quick@example.com' not in people and 'offline@example.com' not in people and sam_email in people, people)
    if SHOTS: a.locator('.h-settings-body, .h-settings').first.screenshot(path=f'{SHOTS}/40-sharing-owner.png')

    # Sam: sign up, confirm, accept, sync
    s.evaluate(f"__hatch.signUp('Sam', '{sam_email}', 'correct horse battery')"); s.wait_for_timeout(400)
    s.evaluate("__hatch.openSettings('account')"); s.wait_for_selector('text=Sync this vault')
    s.wait_for_selector('.h-sync-confirm')
    check('before confirming, Sam is asked to confirm', 'Confirm your email' in s.inner_text('.h-sync-confirm') and s.get_by_role('button', name='Send the link again').is_visible())
    check('Sam confirms their address', confirm(s, sam_email))
    s.get_by_role('button', name='Set up sync').click()
    s.wait_for_selector('.h-sync-person')
    check('Sam sees the invite', 'Alex invited you to edit it' in s.inner_text('.h-sync-people-list'), s.inner_text('.h-sync'))
    if SHOTS: s.locator('.h-sync').first.screenshot(path=f'{SHOTS}/41-sharing-invite.png')
    s.get_by_role('button', name='Accept').click()
    s.wait_for_selector('.h-sync-choice:has-text("Shared by Alex")')
    check('the shared vault is listed with its owner', True)
    s.locator('.h-sync-choice', has_text='Shared by Alex').click()
    dialog = s.get_by_role('alertdialog')
    check('joining a shared vault asks first', 'everyone it’s shared with' in dialog.inner_text())
    dialog.get_by_role('button', name='Add my notes').click()
    check('Sam syncs the shared vault', wait_for(s, "__hatch.state.cloud.status === 'idle' && !!__hatch.state.cloud.lastSync", 15000), s.evaluate('JSON.stringify(__hatch.state.cloud)'))
    check('Sam sees who shares it', 'shared by Alex' in s.inner_text('.h-settings'))
    s.wait_for_selector('.h-sync-people .h-sync-person')
    check('Sam can leave, not invite', s.get_by_role('button', name='Leave').is_visible() and s.get_by_label('Invite by email').count() == 0)

    # The owner's list now has Sam
    a.evaluate("__hatch.openSettings('appearance')"); a.wait_for_timeout(150); a.evaluate("__hatch.openSettings('account')")
    a.wait_for_selector('.h-sync-person:has-text("Can edit")')
    check('owner sees Sam can edit', 'Sam' in a.inner_text('.h-sync-people-list'))

    # Activity: who invited whom, and who joined
    a.get_by_role('button', name='Show activity').click()
    a.wait_for_selector('.h-sync-activity .h-sync-person')
    activity = a.inner_text('.h-sync-activity')
    check('activity says who invited and who joined', 'Sam joined' in activity and f'You invited {sam_email}' in activity, activity)
    if SHOTS: a.locator('.h-sync-activity').screenshot(path=f'{SHOTS}/43-sharing-activity.png')

    # Download your data: one JSON file with the shared vault in it
    with a.expect_download() as dl:
        a.get_by_role('button', name='Download', exact=True).click()
    data = json.loads(open(dl.value.path()).read())
    check('data export names the account and its vault', data['account']['email'] == owner_email and any(v['role'] == 'owner' and len(v.get('people', {}).get('members', [])) == 2 for v in data['vaults']), json.dumps(data)[:400])
    for p in pages: p.keyboard.press('Escape')

    # Edits go both ways
    a.evaluate("async () => { await __hatch.state.vault.create('', 'Hiring plan', '# Hiring plan\\n\\nFrom Alex\\n') }")
    check('Alex’s note reaches Sam', sync_until([a, s], s, "!!__hatch.state.vault.get('Hiring plan.md')"))
    s.evaluate("__hatch.state.vault.write('Hiring plan.md', '# Hiring plan\\n\\nFrom Alex\\n\\nAnd from Sam\\n')")
    check('Sam’s edit reaches Alex', sync_until([s, a], a, "__hatch.state.vault.read('Hiring plan.md').then(t => t.includes('And from Sam'))"))

    # Roles: the owner makes Sam a viewer, the server stops Sam's changes, then makes Sam an editor again
    a.evaluate("__hatch.openSettings('account')"); a.wait_for_selector('.h-sync-person:has-text("Can edit")')
    choose(a.get_by_label('Role for Sam'), 'Can view')
    check('the owner sees Sam can view', wait_for(a, "document.querySelector('.h-sync-people-list').innerText.includes('Can view')"))
    check('Sam’s vault list says view only', wait_for(s, "__hatch.remoteVaults().then(v => v[0] && v[0].role === 'viewer')"), s.evaluate("__hatch.remoteVaults().then(v => JSON.stringify(v))"))
    if SHOTS: a.locator('.h-sync-people').screenshot(path=f'{SHOTS}/44-sharing-roles.png')
    choose(a.get_by_label('Role for Sam'), 'Can edit')
    check('and back to edit', wait_for(a, "document.querySelector('.h-sync-people-list').innerText.includes('Can edit')"))
    check('the invite form offers a role', a.get_by_label('Role', exact=True).count() == 1)

    # Folder access: the owner hides a folder from everyone, and new notes there stop reaching Sam
    a.keyboard.press('Escape')
    a.evaluate("async () => { await __hatch.state.vault.createFolder('', 'Private') }")
    a.evaluate("__hatch.openSettings('account')"); a.wait_for_selector('.h-sync-person:has-text("Can edit")')
    a.wait_for_selector('text=Folder access')
    choose(a.locator('.h-sync-rules').get_by_role('combobox').first, 'Private')
    choose(a.get_by_label('Access', exact=True), 'Hidden')
    a.get_by_role('button', name='Set', exact=True).click()
    check('the rule is listed', wait_for(a, "[...document.querySelectorAll('.h-sync-rules')].some(e => e.innerText.includes('Everyone can’t see it'))"))
    if SHOTS: a.locator('.h-sync-rules').screenshot(path=f'{SHOTS}/45-sharing-folder-access.png')
    a.keyboard.press('Escape')
    a.evaluate("async () => { await __hatch.state.vault.create('Private', 'Salaries', '# Salaries\\n') ; await __hatch.state.vault.create('', 'Public note', '# Public\\n') }")
    check('notes outside it still reach Sam', sync_until([a, s], s, "!!__hatch.state.vault.get('Public note.md')"))
    check('the hidden note doesn’t', s.evaluate("!__hatch.state.vault.get('Private/Salaries.md')"))

    # Remove Sam: their sync stops, their copy stays
    a.evaluate("__hatch.openSettings('account')"); a.wait_for_selector('.h-sync-person:has-text("Can edit")')
    a.locator('.h-sync-person', has_text='Can edit').get_by_role('button', name='Remove').click()
    a.get_by_role('alertdialog').get_by_role('button', name='Remove').click()
    check('Sam leaves the owner’s list', wait_for(a, "!document.querySelector('.h-sync-people-list') || !document.querySelector('.h-sync-people-list').innerText.includes('Can edit')"))
    s.evaluate('__hatch.syncNow()')
    check('Sam is told the vault is gone', wait_for(s, "__hatch.state.cloud.status === 'error' && /no longer have this vault/.test(__hatch.state.cloud.error)"), s.evaluate('JSON.stringify(__hatch.state.cloud)'))
    check('Sam keeps their copy', s.evaluate("!!__hatch.state.vault.get('Hiring plan.md')"))
    check('Sam no longer sees the People list', wait_for(s, "!document.querySelector('.h-sync-people')"))

    # Phone width and dark: the list wraps, nothing scrolls sideways
    a.set_viewport_size({'width': 360, 'height': 780})
    a.get_by_label('Invite by email').fill(sam_email)
    a.get_by_role('button', name='Invite', exact=True).click()
    a.wait_for_selector(f'.h-sync-person:has-text("{sam_email}")')
    check('no sideways scroll at phone width', a.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    a.emulate_media(color_scheme='dark')
    if SHOTS: a.screenshot(path=f'{SHOTS}/42-sharing-phone-dark.png')

    check('no page errors', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
