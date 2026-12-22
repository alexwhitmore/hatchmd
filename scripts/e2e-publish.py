"""Publish a vault as a site, then visit it as other people.

Needs the server on :8787 with HATCH_SITES_HOST=sites.localhost:8787,
HATCH_MAIL=log and HATCH_MAIL_OUTBOX=<OUTBOX>, and an app build pointed at it.
Usage: python3 scripts/e2e-publish.py <url> [screenshot-dir]
"""
import sys, time, zipfile, io, json, os, re
from playwright.sync_api import sync_playwright
from hatch_browser import choose, launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
SERVER = 'http://localhost:8787'
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

stamp = int(time.time())
email = f'pub{stamp}@example.com'
slug = f'cabin-{stamp}'

# Start each run with an empty outbox, so mail from earlier runs can't count
if os.path.exists(OUTBOX): open(OUTBOX, 'w').close()

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    # At 1x: Playwright's emulated 2x lays out the preview's sandboxed frame at half width, so clicks in it miss
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, accept_downloads=True)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.signUp('Alex', '{email}', 'correct horse battery')"); p.wait_for_timeout(500)
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Cabin notes')
    p.get_by_role('radio', name='Docs').click()
    p.locator('.h-publish-folders label', has_text='Projects').locator('input').check()
    p.get_by_label('Address').fill(slug)
    if SHOTS: p.screenshot(path=f'{SHOTS}/21-publish-settings.png')

    with p.expect_download() as dl:
        p.get_by_role('button', name='Download as .zip').click()
    z = zipfile.ZipFile(io.BytesIO(open(dl.value.path(), 'rb').read()))
    names = z.namelist()
    check('download has the site', 'index.html' in names and 'cabin/index.html' in names and any(re.match(r'assets/site-sketch\.[0-9a-f]{10}\.png$', n) for n in names), names)
    check('unpublished notes are not in it', not any('welcome' in n for n in names), names)
    check('diagrams render to SVG', '<svg' in z.read('solar-sizing/index.html').decode())

    # Preview: the site as visitors see it, before it's published, with links that stay inside it
    p.get_by_role('button', name='Preview').click()
    pv = p.locator('.h-site-preview')
    pv.wait_for()
    fr = p.frame_locator('.h-site-preview-frame')
    fr.locator('h1').first.wait_for(timeout=15000)
    check('preview shows the home page', 'Cabin notes' in fr.locator('body').inner_text(), fr.locator('body').inner_text()[:200])
    check('preview styles are written in', fr.locator('body').evaluate("(b) => getComputedStyle(b).fontFamily !== 'Times New Roman' && !document.querySelector('link[rel=stylesheet]')"))
    fr.locator('a[href*="cabin/"]:visible').first.click()
    p.wait_for_function("() => document.querySelector('.h-site-preview-address')?.textContent.includes('cabin')")
    check('a link opens another page of the preview', 'Cabin' in fr.locator('h1').first.inner_text())
    check('pictures show in the preview', fr.locator('img').count() == 0 or fr.locator('img').first.evaluate('(i) => i.src.startsWith("data:")'))
    pv.get_by_role('button', name='Back').click()
    p.wait_for_function("() => document.querySelector('.h-site-preview-address')?.textContent === 'Home'")
    pv.get_by_role('radio', name='Phone').click()
    check('the phone width is phone-sized', p.locator('.h-site-preview-frame').evaluate('(f) => f.getBoundingClientRect().width') <= 392)
    if SHOTS: p.screenshot(path=f'{SHOTS}/21b-preview.png')
    check('nothing was published by previewing', p.locator('.h-publish-url').count() == 0)
    pv.get_by_role('button', name='Close preview').click()
    check('the preview closes', p.locator('.h-site-preview').count() == 0)

    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)
    url = p.locator('.h-publish-url a').get_attribute('href')
    check('each site gets its own address', url == f'http://{slug}.sites.localhost:8787/', url)
    if SHOTS: p.screenshot(path=f'{SHOTS}/22-published.png')

    # Notifications: a digest email, on by default, and it stays off once turned off
    notify = p.locator('#h-publish-notify')
    notify.scroll_into_view_if_needed()
    check('a published site offers notifications', notify.is_visible() and notify.get_by_role('switch').get_attribute('aria-checked') == 'true', notify.inner_text()[:200] if notify.count() else 'missing')
    notify.get_by_role('switch').click()
    p.wait_for_function("document.querySelector('#h-publish-notify [role=switch]').getAttribute('aria-checked') === 'false'")
    check('turning the email off sticks', notify.get_by_role('switch').get_attribute('aria-checked') == 'false')
    notify.get_by_role('switch').click()
    if SHOTS: notify.screenshot(path=f'{SHOTS}/22b-notifications.png')

    # Content API: off until turned on, then every page as JSON that any site can read
    api = p.locator('section', has=p.get_by_role('heading', name='Content API')).last
    api.scroll_into_view_if_needed()
    api.get_by_role('switch').click()
    api.get_by_role('button', name='Copy API address').wait_for()
    if SHOTS: api.screenshot(path=f'{SHOTS}/22c-content-api.png')
    p.get_by_role('button', name='Publish changes').click(); p.wait_for_selector('.h-publish-status', timeout=30000)
    reader = b.new_context().new_page()
    res = reader.goto(url + 'api/pages.json')
    pages = res.json().get('pages', []) if res.ok else []
    check('the content API lists the pages for any site to read', res.headers.get('access-control-allow-origin') == '*' and any(x['url'] == 'cabin/' for x in pages), [res.status, [x.get('url') for x in pages]])
    reader.context.close()

    v = b.new_context(viewport={'width': 1280, 'height': 860}, device_scale_factor=2).new_page()
    # A docs site's home is its landing (no sidebar), so the sidebar is read on a page
    v.goto(url); v.wait_for_selector('main')
    check('anyone can read a public site', 'Cabin notes' in v.inner_text('main'), v.inner_text('body')[:200])
    v.goto(url + 'cabin/'); v.wait_for_selector('.sidebar')
    check('and its pages list the others', 'Cabin build' in v.inner_text('.sidebar'), v.inner_text('body')[:200])
    v.click('.sidebar >> text=Solar sizing'); v.wait_for_selector('math')
    check('math and links work on the site', v.locator('math').count() >= 1 and v.locator('.diagram svg').count() == 1)
    if SHOTS: v.screenshot(path=f'{SHOTS}/23-site.png')
    v.keyboard.press('/'); v.keyboard.type('solar'); v.wait_for_timeout(300)
    check('site search finds pages', 'Solar sizing' in v.inner_text('dialog.search'))
    v.fill('dialog.search input', 'slr'); v.wait_for_timeout(200)
    check('site search finds a title from letters in order', 'Solar sizing' in v.inner_text('dialog.search'))
    v.fill('dialog.search input', 'zzzqqq'); v.wait_for_timeout(200)
    check('site search says when nothing matches', 'No results' in v.inner_text('dialog.search'))
    v.keyboard.press('Escape')

    # Offline, the choice still shows at once, and it reaches the server once the connection is back
    ctx.set_offline(True)
    p.get_by_role('radio', name='Anyone with the link').click()
    check('a sharing change shows at once, even offline', p.get_by_role('radio', name='Anyone with the link').is_checked())
    p.wait_for_timeout(300)
    check('and stays while it waits to be sent', p.get_by_role('radio', name='Anyone with the link').is_checked() and not p.locator('.h-publish [role=alert]').count())
    ctx.set_offline(False); p.wait_for_timeout(2500)
    link = p.locator('.h-publish-url a').get_attribute('href')
    s2 = b.new_context().new_page()
    r = s2.goto(f'http://{slug}.sites.localhost:8787/')
    check('link sites are hidden without the link', r.status == 404, r.status)
    s2.goto(link); 
    check('the link opens it', 'Cabin' in s2.inner_text('body'))

    p.get_by_role('radio', name='Only people you invite').click(); p.wait_for_timeout(500)
    p.get_by_label('Invited emails, one per line').fill('friend@example.com'); p.locator('.h-publish').get_by_label('Title', exact=True).focus(); p.wait_for_timeout(800)
    s3 = b.new_context().new_page()
    s3.goto(f'http://{slug}.sites.localhost:8787/')
    check('invite sites ask strangers for their email', 'sign-in link' in s3.inner_text('body') and 'Cabin' not in s3.inner_text('body'))
    s3.get_by_label('Email').fill('friend@example.com'); s3.get_by_role('button', name='Send link').click()
    s3.wait_for_load_state()
    check('it says a link is on its way', 'on its way' in s3.inner_text('body'))
    if SHOTS: s3.screenshot(path=f'{SHOTS}/24-site-signin.png')
    mails = [json.loads(l) for l in open(OUTBOX)] if os.path.exists(OUTBOX) else []
    mine = [m for m in mails if m['to'] == 'friend@example.com' and slug in m['text']]
    check('the invited person gets an email', len(mine) >= 1, len(mails))
    link = re.search(r'https?://\S+', mine[-1]['text']).group(0) if mine else ''
    s3.goto(link); s3.wait_for_load_state()
    check('the email link lets them in', 'Cabin' in s3.inner_text('body'), s3.inner_text('body')[:200])

    # -- email updates: back to public, turn on the form, subscribe, confirm, send
    p.locator('.h-publish-vis input[type=radio]').first.click(); p.wait_for_timeout(600)
    p.get_by_role('switch', name='Show a subscribe form on the site').click(); p.wait_for_timeout(300)
    p.get_by_role('button', name='Publish changes').click(); p.wait_for_timeout(2500)
    r = b.new_context().new_page()
    r.goto(f'http://{slug}.sites.localhost:8787/')
    check('the site shows a subscribe form', r.locator('.subscribe form').count() == 1)
    r.get_by_label('Email address').fill('reader@example.com'); r.get_by_role('button', name='Subscribe').click(); r.wait_for_load_state()
    check('subscribing asks to confirm by email', 'Check your email' in r.inner_text('body'), r.inner_text('body')[:200])
    mails = [json.loads(l) for l in open(OUTBOX)]
    conf = [m for m in mails if m['to'] == 'reader@example.com' and 'Confirm' in m['subject']]
    check('a confirmation email goes out', len(conf) == 1, len(conf))
    r.goto(re.search(r'https?://\S+', conf[-1]['text']).group(0))
    check('opening the link only asks', 'Yes, subscribe' in r.inner_text('body'))
    r.get_by_role('button', name='Yes, subscribe').click(); r.wait_for_load_state()
    check('the button confirms', 'You’re subscribed' in r.inner_text('body'))
    # The owner confirms their own address before sending anything
    acct = [m for m in mails if m['to'] == email and 'Confirm your email' in m['subject']]
    check('the owner got an account confirmation', len(acct) == 1, [m['subject'] for m in mails])
    if acct: r.goto(re.search(r'https?://\S+', acct[0]['text']).group(0)); r.wait_for_load_state()
    check('the account link confirms', 'all set' in r.inner_text('body'), r.inner_text('body')[:200])
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_timeout(200); p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.wait_for_selector('.h-newsletter-count')
    check('the owner sees one subscriber', '1 subscriber' in p.inner_text('.h-newsletter-count'), p.inner_text('.h-newsletter-count'))
    p.get_by_role('button', name='Send a post').click()
    p.wait_for_selector('.h-newsletter-send')
    choose(p.get_by_label('Post to send'), 'Solar sizing', exact=False)
    p.get_by_role('button', name='Send me a test').click(); p.wait_for_timeout(1200)
    mails = [json.loads(l) for l in open(OUTBOX)]
    test = [m for m in mails if m['to'] == email and m['subject'].startswith('[Test]')]
    check('a test goes only to the owner', len(test) == 1 and not any(m['to'] == 'reader@example.com' and 'Solar' in m['subject'] for m in mails))
    p.get_by_role('button', name='Send to 1 person').click()
    p.get_by_role('button', name='Send', exact=True).click(); p.wait_for_timeout(1500)
    mails = [json.loads(l) for l in open(OUTBOX)]
    got = [m for m in mails if m['to'] == 'reader@example.com' and m['subject'] == 'Solar sizing']
    check('the subscriber gets the post', len(got) == 1, [m['subject'] for m in mails])
    check('links in the email are absolute', bool(got) and f'http://{slug}.sites.localhost:8787/' in got[0]['html'] and 'href="../' not in got[0]['html'])
    check('the email has one-click unsubscribe', bool(got) and 'List-Unsubscribe-Post' in got[0]['headers'])
    if SHOTS: p.locator('.h-publish-section', has_text='Email updates').screenshot(path=f'{SHOTS}/25-newsletter.png')
    unsub = re.search(r'<([^>]+)>', got[0]['headers']['List-Unsubscribe']).group(1) if got else ''
    r.goto(unsub); r.get_by_role('button', name='Unsubscribe').click(); r.wait_for_load_state()
    check('unsubscribing works from the email link', 'unsubscribed' in r.inner_text('body'))

    # The Sites button lists the hosted site and leads to its settings
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    p.get_by_role('button', name='Sites', exact=True).click()
    p.wait_for_selector('.h-sites-row')
    row = p.locator('.h-sites-item').first.inner_text()
    check('the Sites list shows the site, its kind and address', 'Cabin notes' in row and 'Docs' in row and f'{slug}.sites.localhost' in row, row)
    check('it links to subscribers', p.get_by_role('button', name='Subscribers and email updates').count() == 1, p.inner_text('.h-sites'))
    check('one site per vault is explained', 'already has a site' in p.inner_text('.h-sites-foot'))
    if SHOTS: p.wait_for_timeout(250); p.screenshot(path=f'{SHOTS}/26-sites.png')
    p.get_by_role('button', name='Subscribers and email updates').click()
    p.wait_for_selector('#h-publish-newsletter')
    check('and opens the publish settings in the address', p.evaluate("__hatch.state.settingsTab === 'publish' && location.pathname === '/settings/publish'"))
    p.keyboard.press('Escape')
    # Signed out, the hosted list goes away and the vault's own site settings stay
    p.evaluate('__hatch.signOut()'); p.wait_for_timeout(500)
    p.get_by_role('button', name='Sites', exact=True).click(); p.wait_for_selector('.h-sites-foot')
    check('signed out, it offers to sign in', p.locator('.h-sites').get_by_role('button', name='Sign in').count() == 1 and 'Not published yet' not in p.inner_text('.h-sites-foot'), p.inner_text('.h-sites'))
    p.keyboard.press('Escape')

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
