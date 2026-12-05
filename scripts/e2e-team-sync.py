"""Team (apps/team) on real accounts: sign up from the first-visit dialog, sync
the workspace to a new vault, invite a second account, which joins from Team
and starts from the vault's notes, sees the owner as a member, gets the owner's
edits, and opens and restores the page's history from the server.

Needs the server on :8787 with HATCH_MAIL=log, HATCH_MAIL_OUTBOX=<OUTBOX> and
http://localhost:4276 in HATCH_ORIGINS. Builds Team pointed at that server and
serves it on :4276 itself.

Usage: python3 scripts/e2e-team-sync.py [<url, ignored>] [<screenshot dir>]
"""
import functools
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
SHOTS = Path(sys.argv[2]) if len(sys.argv) > 2 else None
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
SERVER = 'http://localhost:8787'
PORT = 4276
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

out = Path(tempfile.mkdtemp(prefix='hatch-team-sync-'))
subprocess.run(['npx', 'vite', 'build', '--outDir', str(out), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/team', check=True, env={**os.environ, 'VITE_HATCH_SERVER': SERVER})
class AppHandler(http.server.SimpleHTTPRequestHandler):
    """Files as they are; any other address gets the app's page"""
    def send_head(self):
        if not Path(self.translate_path(self.path)).exists():
            self.path = '/index.html'
        return super().send_head()
handler = functools.partial(AppHandler, directory=str(out))
handler.log_message = lambda *a: None
server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://localhost:{PORT}/'

stamp = int(time.time())
olive_email = f'olive{stamp}@example.com'
sam_email = f'sam{stamp}@example.com'
PASSWORD = 'correct horse battery'

# Files in the browser's copy of the workspace (OPFS), the way an agent would list the folder
FILES = """async () => {
  const out = []
  const walk = async (dir, at) => { for await (const [name, h] of dir.entries()) { if (h.kind === 'file') out.push(at + name); else await walk(h, at + name + '/') } }
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults').then((d) => d.getDirectoryHandle('default')), '')
  return out.filter((p) => !p.startsWith('.')).sort()
}"""
# A call to the server as the signed-in person
CALL = """async ([path, init]) => {
  const res = await fetch('""" + SERVER + """' + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('team:token') } })
  return { status: res.status, body: await res.json().catch(() => null) }
}"""

def confirm(ctx, address):
    """Open the account confirmation link from the outbox"""
    end = time.time() + 8
    link = None
    while time.time() < end and not link:
        mails = [json.loads(l) for l in open(OUTBOX)] if os.path.exists(OUTBOX) else []
        hits = [m for m in mails if m['to'] == address and 'Confirm your email' in m['subject']]
        if hits: link = re.search(r'https?://\S+', hits[-1]['text']).group(0)
        else: time.sleep(0.2)
    if link:
        r = ctx.new_page(); r.goto(link); r.wait_for_load_state(); r.close()
    return bool(link)

def shot(p, name):
    """The whole window, for a person to look at"""
    if SHOTS:
        p.wait_for_timeout(250)
        p.screenshot(path=str(SHOTS / f'team-sync-{name}.png'))

def sign_up(p, name, email, shots=False):
    who = p.get_by_role('dialog', name='Who are you?')
    who.wait_for()
    if shots: shot(p, '01-who-are-you')
    who.get_by_role('button', name='Sign in instead').click()
    d = p.get_by_role('dialog', name='Sign in to sync')
    if shots: shot(p, '02-sign-in')
    d.get_by_role('button', name='Create an account').click()
    d = p.get_by_role('dialog', name='Create an account')
    d.get_by_label('Name').fill(name)
    d.get_by_label('Email').fill(email)
    d.get_by_label('Password').fill(PASSWORD)
    if shots: shot(p, '03-create-account')
    d.get_by_role('button', name='Create account').click()
    d.wait_for(state='hidden')

def account_row(p, name):
    return p.get_by_role('button', name=re.compile(f'^Signed in as {name}\\.'))

def synced(p, name, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        label = account_row(p, name).get_attribute('aria-label') or ''
        if '. Synced · ' in label: return True
        p.wait_for_timeout(250)
    return False

def sync_now(p, name):
    account_row(p, name).click()
    p.get_by_role('menuitem', name='Sync now').click()
    p.wait_for_timeout(300)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    pages = []
    for _ in range(2):
        ctx = b.new_context(viewport={'width': 1280, 'height': 860}, device_scale_factor=2 if SHOTS else 1)
        p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(URL); p.wait_for_selector('.t-sidebar')
        pages.append(p)
    a, s = pages

    # Olive signs up from the first-visit dialog: her account is who she is here
    sign_up(a, 'Olive', olive_email, shots=True)
    row = account_row(a, 'Olive')
    row.wait_for()
    shot(a, '04-signed-in')
    check('signing up answers who you are, so nobody is asked to pick a name', a.get_by_role('dialog', name='Who are you?').count() == 0 and 'Not synced' in (row.get_attribute('aria-label') or ''))

    row.click()
    shot(a, '05-account-menu')
    a.get_by_role('menuitem', name='Sync with a vault').click()
    d = a.get_by_role('dialog', name='Sync with a vault')
    d.get_by_role('radio', name=re.compile('A new vault')).wait_for()
    shot(a, '06-new-vault')
    check('with no vaults yet, a new one is the choice', d.get_by_role('radio', name=re.compile('A new vault')).is_checked())
    d.get_by_label('Name').fill(f'Northwind {stamp}')
    d.get_by_role('button', name='Sync', exact=True).click()
    d.wait_for(state='hidden')
    check('the workspace syncs to the new vault', synced(a, 'Olive'), row.get_attribute('aria-label'))
    shot(a, '07-synced')
    row.click()
    shot(a, '08-synced-menu')
    a.keyboard.press('Escape')

    # Olive renames a sample page: if Sam's unchanged copy of it went up when he joins, it would come back
    a.goto(URL + 'docs/launch-plan/pricing-notes')
    title = a.locator('textarea.t-title')
    title.wait_for()
    title.fill('Pricing FAQ'); title.press('Enter')
    a.wait_for_function("location.pathname === '/docs/launch-plan/pricing-faq'")
    a.wait_for_timeout(500)
    sync_now(a, 'Olive')
    check('the rename is synced', synced(a, 'Olive'))
    olive_files = a.evaluate(FILES)

    # Olive invites Sam (from Hatch's people settings in real use; here, the same call)
    vaults = a.evaluate(CALL, ['/api/sync/vaults', {}])['body']['vaults']
    vault = next(v for v in vaults if v['name'] == f'Northwind {stamp}')
    check('the vault holds the workspace', vault['files'] >= len(olive_files) - 1, (vault['files'], len(olive_files)))
    sent = a.evaluate(CALL, [f"/api/sync/vaults/{vault['id']}/invites", {'method': 'POST', 'body': json.dumps({'email': sam_email})}])
    check('Olive invites Sam', sent['status'] in (200, 201), sent)

    # Sam: signs up, confirms, and joins from Team
    sign_up(s, 'Sam Rivera', sam_email)
    account_row(s, 'Sam Rivera').wait_for()
    # A page of Sam's own, written before joining: it goes up with him
    s.get_by_role('button', name='New page').click()
    title = s.locator('textarea.t-title')
    title.wait_for()
    title.fill('Sam draft'); title.press('Enter')
    s.wait_for_function("location.pathname === '/docs/sam-draft'")
    s.wait_for_timeout(300)
    check('Sam confirms their address', confirm(s.context, sam_email))
    account_row(s, 'Sam Rivera').click()
    s.get_by_role('menuitem', name='Sync with a vault').click()
    d = s.get_by_role('dialog', name='Sync with a vault')
    invite = d.get_by_role('radio', name=re.compile(f'Northwind {stamp}.*Olive invited you'))
    invite.wait_for()
    check('the invite is offered first, and picked', invite.is_checked())
    fresh = d.get_by_role('switch', name='Leave out the sample notes')
    check('joining leaves out the sample notes unless you say otherwise', fresh.get_attribute('aria-checked') == 'true')
    shot(s, '09-join-invite')
    d.get_by_role('button', name='Join and sync').click()
    d.wait_for(state='hidden', timeout=15000)
    check('Sam syncs the team’s vault', synced(s, 'Sam Rivera'), account_row(s, 'Sam Rivera').get_attribute('aria-label'))
    shot(s, '10-joined')
    sam_files = s.evaluate(FILES)
    check('Sam has the team’s notes and his own page, and his unchanged samples stayed out', sam_files == sorted(olive_files + ['Docs/Sam draft.md']), sorted(set(sam_files) ^ set(olive_files)))

    # Members come from the vault: Olive is on Sam's team without being in Team.md
    s.get_by_role('navigation', name='Workspace').get_by_role('link', name='Website').click()
    s.wait_for_selector('.t-board')
    s.get_by_role('link', name='Write the launch post').first.click()
    s.wait_for_selector('textarea.t-title')
    s.get_by_role('button', name=re.compile('^Assignee:')).click()
    people = s.get_by_role('menu').inner_text()
    shot(s, '11-assignees')
    check('the vault’s people can be assigned: Olive and Sam', 'Olive' in people and 'Sam Rivera' in people, people)
    s.keyboard.press('Escape')
    # Olive's list catches up when Team comes back into view
    a.evaluate("dispatchEvent(new Event('focus'))")
    # No reload: the page that loaded the list before Sam joined
    a.get_by_role('navigation', name='Workspace').get_by_role('link', name='Website').click()
    a.wait_for_selector('.t-board')
    a.get_by_role('link', name='Write the launch post').first.click()
    a.wait_for_selector('textarea.t-title')
    joined = False
    for _ in range(20):
        a.evaluate("dispatchEvent(new Event('focus'))")
        a.get_by_role('button', name=re.compile('^Assignee:')).click()
        joined = 'Sam Rivera' in a.get_by_role('menu').inner_text()
        a.keyboard.press('Escape')
        if joined: break
        a.wait_for_timeout(300)
    check('Olive sees Sam on the team once he joins', joined)

    # Olive edits a page; Sam gets it
    a.get_by_role('navigation', name='Workspace').get_by_role('link', name='Launch plan').click()
    a.wait_for_selector('.ProseMirror')
    a.locator('.ProseMirror p').first.click()
    a.keyboard.press('End')
    a.keyboard.type(' Olive moved the date.')
    a.wait_for_timeout(800)
    sync_now(a, 'Olive')
    check('Olive’s edit is synced', synced(a, 'Olive'))
    s.get_by_role('navigation', name='Workspace').get_by_role('link', name='Launch plan').click()
    s.wait_for_selector('.ProseMirror')
    got = False
    for _ in range(20):
        sync_now(s, 'Sam Rivera')
        if 'Olive moved the date.' in s.locator('.ProseMirror').inner_text(): got = True; break
        s.wait_for_timeout(500)
    check('Sam sees Olive’s edit', got)
    s.locator('.ProseMirror p').first.click()
    # The end of the paragraph, not of the line the click landed on (End stops where a long line wraps)
    s.evaluate("() => { const p = document.querySelector('.ProseMirror p'); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r) }")
    s.wait_for_timeout(100)
    s.keyboard.type(' Sam agreed.')
    s.wait_for_timeout(800)
    sync_now(s, 'Sam Rivera')
    check('Sam’s edit is synced', synced(s, 'Sam Rivera'))

    # The page's history, from the server, with who saved each version
    s.get_by_role('button', name='History').click()
    h = s.get_by_role('dialog', name='Page history')
    h.locator('.h-history-item').first.wait_for()
    items = h.locator('.h-history-item').all_inner_texts()
    check('the history lists versions with who saved them, newest first', len(items) >= 2 and 'Sam Rivera' in items[0] and 'Olive' in items[1], items)
    shot(s, '12-history')
    h.locator('.h-history-item').nth(1).click()
    h.get_by_role('button', name='Restore this version').wait_for()
    shot(s, '13-history-open')
    h.get_by_role('button', name='Restore this version').click()
    shot(s, '14-restore-confirm')
    s.get_by_role('alertdialog').get_by_role('button', name='Restore').click()
    h.wait_for(state='hidden')
    s.wait_for_timeout(500)
    text = s.locator('.ProseMirror').inner_text()
    check('restoring takes the page back to Olive’s version', 'Sam agreed.' not in text and 'Olive moved the date.' in text, text[:200])
    shot(s, '15-restored')
    # The same on a phone: the sidebar's foot and the dialogs fit
    s.set_viewport_size({'width': 390, 'height': 844})
    s.get_by_role('button', name='Open sidebar').click()
    shot(s, '16-phone-sidebar')
    account_row(s, 'Sam Rivera').click()
    s.get_by_role('menuitem', name='Stop syncing this workspace').wait_for()
    shot(s, '17-phone-menu')
    s.keyboard.press('Escape')
    s.keyboard.press('Escape')
    s.set_viewport_size({'width': 1280, 'height': 860})

    # Signing out stops sync and gives back the name picker
    account_row(s, 'Sam Rivera').click()
    s.get_by_role('menuitem', name='Sign out').click()
    s.get_by_role('button', name=re.compile('Sign in to sync')).wait_for()
    check('signing out shows the sign-in row again', s.get_by_role('button', name=re.compile('Sign in to sync')).count() == 1)

    check('no page errors', not errors, errors)
    b.close()

server.shutdown()
print('all passed' if not failures else f'{len(failures)} failed')
sys.exit(1 if failures else 0)
