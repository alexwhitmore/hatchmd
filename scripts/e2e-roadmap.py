"""Roadmap and forms: publish a roadmap, vote, suggest an idea, bring it into the vault.

Needs the server on :8787 with HATCH_SITES_HOST=sites.localhost:8787, and an app build pointed at it.
Usage: python3 scripts/e2e-roadmap.py <url> [screenshot-dir]
"""
import http.server, json, sys, threading, time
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

stamp = int(time.time())
email = f'rm{stamp}@example.com'
slug = f'hatch-rm-{stamp}'
SITE = f'http://{slug}.sites.localhost:8787/'
FILES = {
    'Roadmap/index.md': '# Hatch roadmap\n\nWhat we are building next, and what just shipped.\n',
    'Roadmap/Items/Faster sync.md': '---\nstatus: In progress\n---\n# Faster sync\n\nOpen big vaults in under a second.\n',
    'Roadmap/Items/Mobile app.md': '---\nstatus: Planned\nvotes: 4\n---\n# Mobile app\n\nHatch on iOS and Android.\n',
    'Roadmap/Items/Phone app.md': '---\nstatus: Under review\nmerged: "[[Mobile app]]"\n---\n# Phone app\n\nSame idea, said another way.\n',
    'Roadmap/Items/Canvas.md': '---\nstatus: Done\n---\n# Canvas\n\nBoards of cards and arrows.\n',
    'Roadmap/Items/Comments.md': '---\nstatus: Under review\n---\n# Comments on notes\n\nLeave notes for yourself and others.\n',
    'Roadmap/Changelog/Canvas ships.md': '---\ndate: 2026-11-28\n---\n# Canvas ships\n\nBoards are here.\n',
    'Roadmap/Contact.md': '# Contact\n\n```form\ntitle: Get in touch\nfolder: Leads\nfields:\n  - Name*\n  - Email (email)*\n  - Topic (Sales | Support | Press)\n  - Message (long)\nbutton: Send message\n```\n',
}

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.signUp('Alex', '{email}', 'correct horse battery')"); p.wait_for_timeout(500)
    for path, text in FILES.items():
        p.evaluate(f"__hatch.state.vault.write({json.dumps(path)}, {json.dumps(text)})")
    p.wait_for_timeout(300)
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Hatch')
    p.get_by_role('radio', name='Roadmap').click()
    p.get_by_role('switch', name='Let visitors suggest ideas').click()
    p.get_by_role('switch', name='Let visitors follow ideas').click()
    p.locator('.h-publish-folders label', has_text='Roadmap').locator('input').check()
    p.get_by_label('Address').fill(slug)
    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)
    check('the roadmap is published', p.locator('.h-publish-url a').get_attribute('href') == SITE)
    p.get_by_role('button', name='Copy embed code', exact=True).wait_for()
    p.get_by_role('button', name='Show embed codes').click()
    p.get_by_role('button', name='Copy embed code for Get in touch').wait_for(timeout=15000)
    check('publish settings list the forms to embed', True)
    p.get_by_label('Send new form responses to').fill('https://10.0.0.1/hook')
    p.get_by_role('button', name='Add webhook').click()
    p.get_by_role('alert').filter(has_text='public internet').wait_for(timeout=5000)
    p.get_by_label('Send new form responses to').fill('https://hooks.example.com/hatch')
    p.get_by_role('button', name='Add webhook').click()
    p.get_by_role('button', name='Send a test').wait_for(timeout=5000)
    check('a webhook can be added, and private addresses are refused', p.get_by_text('https://hooks.example.com/hatch').count() == 1)
    if SHOTS: p.locator('.h-publish-section', has_text='Webhook').screenshot(path=f'{SHOTS}/66-webhook.png')
    if SHOTS: p.locator('.h-publish-section[aria-label="Roadmap"]').screenshot(path=f'{SHOTS}/63-roadmap-settings.png')

    v = b.new_context(viewport={'width': 1280, 'height': 900}, device_scale_factor=2).new_page()
    v.on('pageerror', lambda e: errors.append(str(e)))
    v.goto(SITE); v.wait_for_selector('.roadmap')
    cols = v.locator('.rm-col h2').all_inner_texts()
    check('columns follow the status order', [c.split()[0] for c in cols] == ['Under', 'Planned', 'In', 'Done'], cols)
    btn = v.locator('.rm-card', has_text='Mobile app').locator('.vote button')
    check('live counts replace the ones in the notes', btn.locator('.count').inner_text() == '0', btn.inner_text())
    btn.click(); v.wait_for_timeout(600)
    check('voting counts and marks the button', btn.get_attribute('aria-pressed') == 'true' and btn.locator('.count').inner_text() == '1', (btn.get_attribute('aria-pressed'), btn.inner_text()))
    v.reload(); v.wait_for_timeout(600)
    btn = v.locator('.rm-card', has_text='Mobile app').locator('.vote button')
    check('the vote is still there after a reload', btn.get_attribute('aria-pressed') == 'true' and btn.locator('.count').inner_text() == '1')
    check('a merged duplicate is off the board', v.locator('.rm-card', has_text='Phone app').count() == 0)
    check('the changelog is in the menu', v.locator('.top nav a', has_text='Changelog').count() == 1)
    if SHOTS: v.screenshot(path=f'{SHOTS}/60-roadmap.png', full_page=True)
    v.goto(SITE + 'roadmap/items/phone-app/'); v.wait_for_selector('.rm-merged')
    check('a merged idea has no follow form', v.locator('.rm-follow').count() == 0)
    v.goto(SITE + 'roadmap/items/mobile-app/'); v.wait_for_selector('.rm-follow')
    check('an idea page has a follow form', v.get_by_role('button', name='Follow').count() == 1)
    if SHOTS: v.screenshot(path=f'{SHOTS}/64-roadmap-follow.png', full_page=True)
    v.goto(SITE + 'roadmap/items/phone-app/'); v.wait_for_selector('.rm-merged')
    check('a merged page points to the item it went into', v.locator('.rm-merged a').inner_text() == 'Mobile app' and v.locator('.vote').count() == 0)
    # Another site frames the embed: it shows, with live counts
    # A real server on another port (a page the browser makes up itself counts as the public internet, and can't frame localhost)
    page_html = f'<!doctype html><title>Help center</title><h1>What we are building</h1><iframe src="{SITE}embed.html" title="Roadmap" width="420" height="420" style="border:0"></iframe>'.encode()
    form_html = f'<!doctype html><title>Landing</title><h1>Talk to us</h1><iframe src="{SITE}embed/form-get-in-touch.html" title="Contact" width="480" height="640" style="border:0"></iframe>'.encode()
    class Other(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = form_html if self.path == '/form' else page_html
            self.send_response(200); self.send_header('content-type', 'text/html'); self.end_headers(); self.wfile.write(body)
        def log_message(self, *a): pass
    other = http.server.HTTPServer(('127.0.0.1', 0), Other)
    threading.Thread(target=other.serve_forever, daemon=True).start()
    v.goto(f'http://127.0.0.1:{other.server_port}/')
    f = v.frame_locator('iframe')
    f.locator('.rm-embed-list').wait_for(timeout=10000)
    v.wait_for_timeout(500)
    first = f.locator('.rm-embed-list li').first
    check('the embed shows on another site, most votes first, counts live', 'Mobile app' in first.inner_text() and first.locator('[data-count]').inner_text() == '1', first.inner_text())
    check('the embed leaves out what is done and what was merged', f.locator('.rm-embed-list', has_text='Canvas').count() == 0 and f.locator('.rm-embed-list', has_text='Phone app').count() == 0)
    if SHOTS: v.screenshot(path=f'{SHOTS}/62-roadmap-embed.png')
    v.goto(f'http://127.0.0.1:{other.server_port}/form')
    ff = v.frame_locator('iframe')
    ff.get_by_label('Name').fill('Jo'); ff.get_by_label('Email').fill('jo@example.com')
    # (A page screenshot right before the click loses the click inside the frame, so the picture comes after)
    ff.get_by_role('button', name='Send message').click()
    ff.get_by_text('came through').wait_for(timeout=10000)
    if SHOTS: v.screenshot(path=f'{SHOTS}/65-form-embed-sent.png')
    check('a form embedded on another site sends, and answers in the frame', ff.get_by_role('link', name='Back to the form').count() == 1)
    v.goto(SITE); v.wait_for_selector('.roadmap')
    v.get_by_label('Idea', exact=True).fill('Dark mode for published sites')
    v.get_by_label('Details optional', exact=True).fill('Sites should follow the reader\'s system theme.')
    v.get_by_role('button', name='Send idea').click(); v.wait_for_load_state()
    check('suggesting an idea works', 'Thanks for the idea' in v.inner_text('body'), v.inner_text('body')[:200])
    v.goto(SITE + 'roadmap/contact/'); v.wait_for_selector('.site-form')
    v.get_by_label('Name').fill('Riley'); v.get_by_label('Email').fill('riley@example.com')
    v.get_by_label('Topic').select_option('Press'); v.get_by_label('Message').fill('Can we write about Hatch?')
    if SHOTS: v.locator('.site-form').screenshot(path=f'{SHOTS}/61-form.png')
    v.get_by_role('button', name='Send message').click(); v.wait_for_load_state()
    check('a hand-written form works', 'came through' in v.inner_text('body'), v.inner_text('body')[:200])

    # -- into the vault
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    p.evaluate("__hatch.openPalette('>bring in form')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    p.wait_for_function("__hatch.state.vault.has('Leads/Riley.md') && __hatch.state.vault.has('Leads/Jo.md') && __hatch.state.vault.has('Ideas/Dark mode for published sites.md')", timeout=15000)
    lead = p.evaluate("__hatch.state.vault.read('Leads/Riley.md')")
    check('the form response is a note with properties', 'topic: "Press"' in lead and 'Can we write about Hatch?' in lead and 'publish: false' in lead, lead)
    wait_true(p, "__hatch.state.vault.read('Roadmap/Items/Mobile app.md').then(t => t.includes('votes: 1'))", 10)
    check('vote counts come back into the notes', True)
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
