"""Workspaces end to end against a real server: make one, invite someone, they join, change
their role, the rules (two-step needs your own first), an email domain's TXT record, single sign-on
setup and sign-in, user provisioning, and activity (filters, export, SIEM).

Usage: python3 scripts/e2e-workspaces.py <url> [server url] [screenshot-dir]
"""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import choose, launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[3] if len(sys.argv) > 3 else None
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
DNS_FILE = os.environ.get('DNS_FILE')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

stamp = int(time.time() * 1000)
alex_email, sam_email = f'alex{stamp}@example.com', f'sam{stamp}@example.com'

def confirm(p, address):
    """Open the account confirmation link from the outbox"""
    end, link = time.time() + 8, None
    while time.time() < end and not link:
        mails = [json.loads(l) for l in open(OUTBOX)] if os.path.exists(OUTBOX) else []
        hits = [m for m in mails if m['to'] == address and 'Confirm your email' in m['subject']]
        if hits: link = re.search(r'https?://\S+', hits[-1]['text']).group(0)
        else: time.sleep(0.2)
    if link:
        r = p.context.new_page(); r.goto(link); r.wait_for_load_state(); r.close()
    return bool(link)

def signed_up(b, email, errors):
    p = b.new_context(viewport={'width': 1280, 'height': 800}).new_page()
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_selector('.h-signin')
    p.get_by_role('button', name='New here? Create an account').click()
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill('correct horse battery')
    p.get_by_role('button', name='Create account', exact=True).click()
    p.locator('#set-panel').get_by_text('Two-step sign-in').wait_for(timeout=8000)
    p.evaluate("__hatch.openSettings('workspace')")
    return p

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    alex = signed_up(b, alex_email, errors)
    panel = alex.locator('#set-panel')
    panel.get_by_role('button', name='New workspace').wait_for(timeout=8000)
    check('offers to make a workspace', panel.get_by_text('Make a workspace').count() == 1)

    panel.get_by_role('button', name='New workspace').click()
    dlg = alex.locator('.h-security-dialog')
    dlg.get_by_label('Name').fill('Acme')
    dlg.get_by_role('button', name='Make workspace').click()
    panel.get_by_role('heading', name='Acme').wait_for(timeout=8000)
    check('shows the new workspace with you as owner', 'Owner, you' in panel.inner_text())

    # Invite Sam as a viewer
    panel.get_by_label('Invite by email').fill(sam_email)
    choose(panel.get_by_label('Role', exact=True), 'Viewer')
    panel.get_by_role('button', name='Invite', exact=True).click()
    panel.get_by_text(f'Invited {sam_email}').first.wait_for(timeout=8000)
    # The notice can show before the list reloads, so wait for the row itself
    panel.get_by_text('Invited as viewer').wait_for(timeout=8000)
    check('lists the invite', panel.get_by_text('Invited as viewer').count() == 1)
    if SHOTS: alex.screenshot(path=f'{SHOTS}/workspace-owner.png')

    sam = signed_up(b, sam_email, errors)
    sp = sam.locator('#set-panel')
    sp.get_by_text('once you confirm your email').wait_for(timeout=8000)
    check('asks them to confirm their address first', True)
    check('they confirm it', confirm(sam, sam_email))
    sam.evaluate("__hatch.openSettings('appearance')"); sam.evaluate("__hatch.openSettings('workspace')")
    sp.get_by_role('button', name='Join', exact=True).wait_for(timeout=8000)
    check('the invite waits for them', sp.get_by_text('Join Acme').count() == 1)
    sp.get_by_role('button', name='Join', exact=True).click()
    sp.get_by_role('heading', name='Acme').wait_for(timeout=8000)
    check('they join as a viewer', 'Viewer, you' in sp.inner_text())
    check('viewers see no rules', sp.get_by_role('heading', name='Rules').count() == 0)

    # Make Sam a member from the row's menu
    alex.evaluate("__hatch.openSettings('appearance')"); alex.evaluate("__hatch.openSettings('workspace')")
    choose(panel.get_by_label(f'Role for {sam_email}'), 'Member')
    meta = panel.locator('.h-sync-person', has_text=sam_email).locator('.h-sync-meta')
    alex.wait_for_function("el => el.textContent.includes('Member')", arg=meta.element_handle(), timeout=8000)
    check('changes a role', 'Member' in meta.inner_text())

    # Rules: two-step needs it on for yourself first
    panel.get_by_role('switch', name='Require two-step sign-in').click()
    panel.get_by_role('alert').wait_for(timeout=8000)
    check('two-step rule asks for your own first', 'two-step' in panel.get_by_role('alert').inner_text().lower())

    # An email domain: shows the TXT record to add
    panel.get_by_label('Add an email domain').fill('acme-e2e.dev')
    panel.get_by_role('button', name='Add', exact=True).click()
    panel.locator('.h-workspace-record').wait_for(timeout=8000)
    record = panel.locator('.h-workspace-record').inner_text()
    check('shows the TXT record', '_hatch.acme-e2e.dev' in record)
    if DNS_FILE:
        value = record.split(' TXT ')[1].strip()
        table = json.load(open(DNS_FILE)) if os.path.exists(DNS_FILE) else {}
        table.setdefault('txt', {})['_hatch.acme-e2e.dev'] = [value]
        json.dump(table, open(DNS_FILE, 'w'))
        panel.get_by_role('button', name='Check').click()
        panel.get_by_text('Verified', exact=True).wait_for(timeout=8000)
        check('verifies the domain once the record is there', panel.get_by_text('Add this TXT record').count() == 0)
        # Single sign-on: the setup form shows the addresses to give the identity provider
        panel.get_by_role('button', name='Set up single sign-on').click()
        check('single sign-on shows the OIDC redirect URI', '/api/auth/sso/callback/ws-' in panel.locator('.h-sso-setup').inner_text())
        panel.get_by_role('radio', name='SAML').click()
        check('and the SAML sign-in URL', '/api/auth/sso/saml2/sp/acs/ws-' in panel.locator('.h-sso-setup').inner_text())
        if SHOTS: panel.locator('.h-sso-form').scroll_into_view_if_needed(); alex.screenshot(path=f'{SHOTS}/workspace-sso.png')
        panel.get_by_role('button', name='Cancel').click()
        # User provisioning: the token is shown once, after the password, and the directory adds someone with it
        panel.get_by_role('button', name='Turn on user provisioning').click()
        step = alex.locator('.h-security-dialog')
        step.get_by_label('Password').fill('correct horse battery')
        step.get_by_role('button', name='Continue').click()
        panel.get_by_text('Copy it now').wait_for(timeout=8000)
        token = panel.locator('.h-sso-setup code').nth(1).inner_text()
        check('shows the provisioning token once', token.startswith('hscim_'))
        if SHOTS: panel.locator('.h-sso-setup').last.scroll_into_view_if_needed(); alex.screenshot(path=f'{SHOTS}/workspace-scim.png')
        import urllib.request
        server = (sys.argv[2] if len(sys.argv) > 2 else 'http://localhost:8787').rstrip('/')
        body = json.dumps({'schemas': ['urn:ietf:params:scim:schemas:core:2.0:User'], 'userName': f'dir{stamp}@acme-e2e.dev', 'emails': [{'value': f'dir{stamp}@acme-e2e.dev', 'primary': True}], 'name': {'givenName': 'Dee', 'familyName': 'Rector'}, 'active': True}).encode()
        req = urllib.request.Request(f'{server}/api/auth/scim/v2/Users', data=body, method='POST', headers={'authorization': f'Bearer {token}', 'content-type': 'application/scim+json'})
        check('the directory adds a person with it', urllib.request.urlopen(req).status == 201)
        alex.evaluate("__hatch.openSettings('appearance')"); alex.evaluate("__hatch.openSettings('workspace')")
        panel.get_by_text(f'dir{stamp}@acme-e2e.dev').first.wait_for(timeout=8000)
        check('they show as a member', True)

    panel.get_by_role('button', name='Show activity').click()
    panel.get_by_text('created the workspace').wait_for(timeout=8000)
    check('activity lists what happened', panel.get_by_text('added the domain acme-e2e.dev').count() == 1)
    # Filters: one kind at a time
    choose(panel.get_by_label('Show', exact=True), 'People and roles')
    alex.wait_for_timeout(300)
    check('filtering by kind hides the rest', panel.get_by_text('added the domain acme-e2e.dev').count() == 0 and panel.get_by_text('created the workspace').count() == 0)
    choose(panel.get_by_label('Show', exact=True), 'Everything')
    panel.get_by_text('created the workspace').wait_for(timeout=8000)
    with alex.expect_download() as dl:
        panel.get_by_role('button', name='Download CSV').click()
    check('downloads the activity as CSV', dl.value.suggested_filename.startswith('hatch-activity-') and dl.value.suggested_filename.endswith('.csv'))
    # Sending to a SIEM: the signing secret is shown once, after the password
    panel.get_by_label('Address to send to').fill('https://siem.example.com/hatch')
    panel.get_by_role('button', name='Start sending').click()
    step = alex.locator('.h-security-dialog')
    alex.wait_for_timeout(500)
    if step.count():
        step.get_by_label('Password').fill('correct horse battery')
        step.get_by_role('button', name='Continue').click()
    panel.get_by_text('Signing secret').wait_for(timeout=8000)
    check('shows the signing secret once', panel.locator('.h-sso-setup code').last.inner_text().startswith('whsec_'))
    check('shows where activity goes', panel.get_by_text('https://siem.example.com/hatch', exact=True).count() == 1)
    if SHOTS: panel.get_by_text('Send to your SIEM').scroll_into_view_if_needed(); alex.screenshot(path=f'{SHOTS}/workspace-activity.png')
    if SHOTS: alex.screenshot(path=f'{SHOTS}/workspace-rules.png')

    alex.set_viewport_size({'width': 375, 'height': 740}); alex.wait_for_timeout(200)
    check('no sideways scroll on a phone', alex.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    if SHOTS: alex.screenshot(path=f'{SHOTS}/workspace-phone.png')
    # Single sign-on from the sign-in screen goes to the server and comes back to the app with its answer
    sso = b.new_context(viewport={'width': 1280, 'height': 800}).new_page()
    sso.on('pageerror', lambda e: errors.append(str(e)))
    sso.goto(URL); sso.wait_for_selector('.h-editor h1')
    sso.evaluate("__hatch.openSettings('account')"); sso.wait_for_selector('.h-signin')
    sso.get_by_label('Email').fill(f'pat{stamp}@nosso.example')
    sso.get_by_role('button', name='Sign in with single sign-on').click()
    check('single sign-on keeps the email', sso.get_by_label('Work email').input_value() == f'pat{stamp}@nosso.example')
    sso.get_by_role('button', name='Continue').click()
    sso.get_by_text('doesn’t use single sign-on').wait_for(timeout=8000)
    check('comes back saying the workspace has none', True)
    check('the answer is taken off the address', '#sso' not in sso.url)
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
