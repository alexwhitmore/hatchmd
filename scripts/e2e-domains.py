"""Move a published site to its owner's own domain.

Needs the server on :8787 with HATCH_SITES_HOST=sites.localhost:8787 and
HATCH_DNS_FILE=<DNS_FILE> (DNS records from a file, since a test can't set real
ones), and an app build pointed at it.
Usage: python3 scripts/e2e-domains.py <url> [screenshot-dir]
"""
import sys, time, json, os
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
DNS_FILE = os.environ.get('DNS_FILE', '/tmp/claude-0/dns.json')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

stamp = int(time.time())
email = f'dom{stamp}@example.com'
slug = f'garden-{stamp}'
domain = f'garden{stamp}.example.net'
def dns(table):
    with open(DNS_FILE, 'w') as f: json.dump(table, f)
dns({'addresses': {'cname.sites.localhost': ['127.0.0.1']}})

with sync_playwright() as pw:
    # The browser sends the made-up domain to the local server
    b = launch(pw, args=['--no-sandbox', f'--host-resolver-rules=MAP {domain} 127.0.0.1'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, color_scheme='dark' if os.environ.get('DARK') else 'light')
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.signUp('Alex', '{email}', 'correct horse battery')"); p.wait_for_timeout(500)
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Garden notes')
    p.locator('.h-publish-folders label', has_text='Projects').locator('input').check()
    p.get_by_label('Address').fill(slug)
    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)

    # Add the domain: the records to set up show at once
    section = p.locator('#h-publish-domain')
    section.wait_for()
    section.get_by_label('Your own domain').fill(f'https://{domain.upper()}/')
    section.get_by_role('button', name='Add domain').click()
    section.get_by_text('Waiting for DNS').wait_for()
    text = section.inner_text()
    check('it shows the domain cleaned up', domain in text and domain.upper() not in text, text)
    check('it asks for a CNAME to the server', f'cname.sites.localhost' in text, text)
    txt_value = section.locator('.h-publish-record').nth(1).locator('code').nth(1).inner_text()
    check('it asks for a TXT record that proves the domain', section.locator('.h-publish-record').nth(1).locator('code').first.inner_text() == f'_hatch.{domain}' and txt_value.startswith('hatch-verify='), txt_value)
    section.get_by_role('button', name='Copy the TXT value').click(); p.wait_for_timeout(200)
    check('copy puts the value on the clipboard', p.evaluate('navigator.clipboard.readText()') == txt_value)
    if SHOTS:
        section.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/domain-waiting.png')

    v = b.new_context(viewport={'width': 1280, 'height': 860}).new_page()
    r = v.goto(f'http://{domain}:8787/')
    check('nothing is served there before the domain is proven', r.status == 404, r.status)

    # The owner adds the records; Check now picks them up
    dns({'addresses': {'cname.sites.localhost': ['127.0.0.1']}, 'cname': {domain: ['cname.sites.localhost']}, 'txt': {f'_hatch.{domain}': [txt_value]}})
    section.get_by_role('button', name='Check now').click()
    section.get_by_text('Connected').wait_for()
    check('it says the site is live there', f'live at {domain}' in section.inner_text(), section.inner_text())
    p.wait_for_function(f"document.querySelector('.h-publish-url a')?.textContent.includes('{domain}')", timeout=5000)
    check('the site address becomes the domain', domain in p.locator('.h-publish-url a').inner_text())
    if SHOTS:
        section.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/domain-connected.png')

    r = v.goto(f'http://{domain}:8787/')
    check('the site is served on its domain', r.status == 200 and 'Garden notes' in v.title(), (r.status, v.title()))
    r = v.goto(f'http://{slug}.sites.localhost:8787/')
    check('its old address moves visitors to the domain', v.url.startswith(f'http://{domain}'), v.url)

    # Publishing again writes the domain into the pages, for search engines
    p.get_by_role('button', name='Publish changes').click()
    canonical = None
    for _ in range(40):
        p.wait_for_timeout(250)
        v.goto(f'http://{domain}:8787/')
        if v.locator('link[rel=canonical]').count():
            canonical = v.locator('link[rel=canonical]').get_attribute('href'); break
    check('pages name the domain as their address', canonical is not None and domain in canonical, canonical)

    # Phone width: the records wrap instead of pushing the page sideways
    p.set_viewport_size({'width': 375, 'height': 812}); p.wait_for_timeout(200)
    wide = p.evaluate("(() => { const edge = document.querySelector('.h-publish').getBoundingClientRect().right; return [...document.querySelectorAll('#h-publish-domain *')].filter(e => e.getBoundingClientRect().right > edge + 1).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right) + '>' + Math.round(edge)) })()")
    check('nothing sticks out at phone width', not wide, wide)
    if SHOTS:
        section.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/domain-phone.png')
    p.set_viewport_size({'width': 1360, 'height': 900})

    section.get_by_role('button', name='Remove domain').click()
    p.get_by_role('dialog').get_by_role('button', name='Remove', exact=True).click()
    section.get_by_label('Your own domain').wait_for()
    v = b.new_context(viewport={'width': 1280, 'height': 860}).new_page()
    r = v.goto(f'http://{slug}.sites.localhost:8787/')
    check('removing it brings the old address back', r.status == 200 and v.url.startswith(f'http://{slug}.'), (r.status, v.url))
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'{len(failures)} failed'); sys.exit(1)
print('all passed')
