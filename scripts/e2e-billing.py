"""The Plan screen: what the account is on, choosing a plan, managing billing.

Needs the server on :8787 and an app build pointed at it (scripts/check.sh runs
it). The server runs without a payment provider there, so this suite adds the
account's plan to /api/me and answers checkout and the portal itself. The
server side of billing (webhooks, limits) is covered by apps/server/src/billing.test.ts.

Usage: python3 scripts/e2e-billing.py <url> [screenshot-dir]
"""
import json, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
URL = BASE + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

PLANS = [
    {'id': 'free', 'title': 'Free', 'price': 0, 'blurb': 'Sync one vault and publish one site.', 'features': ['Sync', 'Published sites']},
    {'id': 'pro', 'title': 'Pro', 'price': 600, 'blurb': 'More vaults and sites, live editing and email updates.', 'features': ['Sync', 'Live editing']},
    {'id': 'careers', 'title': 'Careers', 'price': 2900, 'blurb': 'Everything in Pro, plus a careers site that takes applications.', 'features': ['Careers']},
]
FREE = {'plan': 'free', 'status': 'free', 'renews': None, 'ends': None, 'manage': False, 'plans': PLANS}
# 15 January 2031, noon UTC: the same day in every time zone
PRO = {**FREE, 'plan': 'pro', 'status': 'active', 'renews': 1926244800000, 'manage': True}
state = {'billing': FREE}
asked = []

def me(route):
    res = route.fetch()
    body = res.json() if res.status == 200 else None
    if body and body.get('user'): body['billing'] = state['billing']
    route.fulfill(response=res, json=body) if body else route.fulfill(response=res)

def billing(route):
    req = route.request
    if req.method == 'OPTIONS':
        return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST'})
    asked.append((req.url.split('/api/billing/')[1], json.loads(req.post_data or '{}')))
    route.fulfill(json={'url': BASE + '/paid.html'}, headers={'access-control-allow-origin': '*'})

email = f'plan{int(time.time())}@example.com'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
    p.route('**/api/me', me)
    p.route('**/api/billing/*', billing)
    p.route('**/paid.html', lambda r: r.fulfill(body='<!doctype html><title>Paid</title><h1>Paid</h1>', content_type='text/html'))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # No plan screen before signing in
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_selector('.h-signin')
    check('no Plan tab when signed out', p.get_by_role('tab', name='Plan').count() == 0)
    p.get_by_role('button', name='New here? Create an account').click()
    p.get_by_label('Name').fill('Alex')
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill('correct horse battery')
    p.get_by_role('button', name='Create account', exact=True).click()
    p.get_by_role('tab', name='Plan').wait_for(timeout=8000)
    check('Plan tab shows once signed in', p.get_by_role('tab', name='Plan').count() == 1)

    p.get_by_role('tab', name='Plan').click()
    panel = p.locator('#set-panel')
    panel.get_by_text('You’re on Free.').wait_for()
    check('says the current plan', 'You’re on Free.' in panel.inner_text())
    rows = panel.locator('.h-setting')
    check('lists every plan', rows.count() == 3, rows.count())
    check('free is marked current', 'Current plan' in rows.nth(0).inner_text())
    check('prices in words', '$6 a month' in rows.nth(1).inner_text() and '$29 a month' in rows.nth(2).inner_text(), panel.inner_text())
    check('no manage button before paying', panel.get_by_role('button', name='Manage billing').count() == 0)
    if SHOTS:
        p.screenshot(path=f'{SHOTS}/billing-free.png')
        p.emulate_media(color_scheme='dark'); p.evaluate("__hatch.setThemePref && __hatch.setThemePref('dark')"); p.wait_for_timeout(200)
        p.screenshot(path=f'{SHOTS}/billing-free-dark.png')
        p.emulate_media(color_scheme='light'); p.evaluate("__hatch.setThemePref && __hatch.setThemePref('system')")

    # Choosing a plan goes to the payment page and comes back here
    choose = panel.get_by_role('button', name='Choose Pro')
    choose.focus(); p.keyboard.press('Enter')
    p.wait_for_url('**/paid.html', timeout=8000)
    check('choosing a plan opens checkout', p.url.endswith('/paid.html'))
    check('asks for that plan', asked and asked[-1][0] == 'checkout' and asked[-1][1].get('plan') == 'pro', asked)
    check('comes back to the app', asked and str(asked[-1][1].get('returnTo', '')).startswith(BASE + '/'), asked)

    # Paid: back in the app
    state['billing'] = PRO
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('plan')")
    panel = p.locator('#set-panel')
    panel.get_by_text('It renews on').wait_for(timeout=8000)
    check('says when it renews', 'You’re on Pro. It renews on' in panel.inner_text() and '2031' in panel.inner_text(), panel.inner_text())
    check('pro is marked current', 'Current plan' in panel.locator('.h-setting', has_text='$6 a month').inner_text())
    check('switching goes through billing', panel.get_by_role('button', name='Switch to Careers').count() == 1)
    check('free has no button once paying', panel.locator('.h-setting', has_text='Sync one vault').get_by_role('button').count() == 0)
    if SHOTS:
        p.wait_for_timeout(400)
        p.screenshot(path=f'{SHOTS}/billing-pro.png')
    panel.get_by_role('button', name='Manage billing').click()
    p.wait_for_url('**/paid.html', timeout=8000)
    check('manage billing opens the portal', asked[-1][0] == 'portal', asked)

    # Set to end
    state['billing'] = {**PRO, 'renews': None, 'ends': 1926244800000}
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('plan')")
    p.locator('#set-panel').get_by_text('Then you move to Free').wait_for(timeout=8000)
    check('says when a cancelled plan ends', 'You’re on Pro until' in p.locator('#set-panel').inner_text())

    # Phone
    ph = b.new_context(viewport={'width': 375, 'height': 760}, is_mobile=True, has_touch=True)
    q = ph.new_page(); q.on('pageerror', lambda e: errors.append(str(e)))
    q.route('**/api/me', me)
    token = p.evaluate("localStorage.getItem('hatch:token')")
    q.goto(URL); q.evaluate(f"localStorage.setItem('hatch:token', {json.dumps(token)})")
    q.goto(URL); q.wait_for_selector('.h-editor h1', state='attached')
    q.evaluate("__hatch.openSettings('plan')")
    q.locator('#set-panel').get_by_text('Then you move to Free').wait_for(timeout=8000)
    wide = q.evaluate('document.documentElement.scrollWidth > innerWidth')
    check('fits a phone', not wide)
    small = q.evaluate("[...document.querySelectorAll('#set-panel button')].filter(b => { const r = b.getBoundingClientRect(); return r.height < 44 }).map(b => b.textContent)")
    check('buttons are big enough to tap', not small, small)
    if SHOTS:
        q.wait_for_timeout(400)
        q.screenshot(path=f'{SHOTS}/billing-phone.png')

    check('no page errors', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
