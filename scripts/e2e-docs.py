"""Docs sites: import a Mintlify repo, publish it as docs, then read it as a visitor.

Imports a .zip of a Mintlify docs folder through the Import dialog, checks
the notes and the site settings it brings, downloads the built site, serves
it, and uses the header, tabs, sidebar, search, page menu and Markdown copy.

Usage: python3 scripts/e2e-docs.py <url> [screenshot-dir]
"""
import io, json, os, sys, tempfile, threading, zipfile, functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

DOCS_JSON = {
    'name': 'Acme',
    'colors': {'primary': '#0E9F6E'},
    'logo': {'light': '/logo/light.svg', 'dark': '/logo/dark.svg'},
    'navbar': {'links': [{'label': 'GitHub', 'href': 'https://github.com/acme'}], 'primary': {'type': 'button', 'label': 'Sign up', 'href': 'https://acme.dev/signup'}},
    'navigation': {'tabs': [
        {'tab': 'Guides', 'groups': [{'group': 'Get started', 'pages': ['introduction', 'quickstart']}, {'group': 'Concepts', 'pages': ['concepts/projects']}]},
        {'tab': 'Reference', 'groups': [{'group': 'Settings', 'pages': ['reference/settings']}]},
    ]},
}
SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="80" height="20" rx="4" fill="#0E9F6E"/></svg>'
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('acme-docs/docs.json', json.dumps(DOCS_JSON))
    z.writestr('acme-docs/logo/light.svg', SVG)
    z.writestr('acme-docs/logo/dark.svg', SVG.replace('#0E9F6E', '#34D399'))
    z.writestr('acme-docs/introduction.mdx', '---\ntitle: Introduction\ndescription: Acme keeps your projects in one place.\n---\n\nStart with the [quickstart](/quickstart).\n\n<CardGroup cols={2}>\n  <Card title="Quickstart" href="/quickstart">Up and running in five minutes.</Card>\n  <Card title="Projects" href="/concepts/projects">How work is organized.</Card>\n</CardGroup>\n')
    z.writestr('acme-docs/quickstart.mdx', '---\ntitle: Quickstart\ndescription: Install Acme and make your first project.\n---\n\n## Install\n\n<Steps>\n  <Step title="Get the CLI">\n    ```bash\n    npm i -g acme\n    ```\n  </Step>\n  <Step title="Sign in">\n    Run `acme login`.\n  </Step>\n</Steps>\n\n## Make a project\n\n<CodeGroup>\n```js app.js\nacme.create("demo")\n```\n```py app.py\nacme.create("demo")\n```\n</CodeGroup>\n\n<Tip>Projects can be renamed later.</Tip>\n')
    z.writestr('acme-docs/concepts/projects.mdx', '---\ntitle: Projects\n---\n\nA project holds your work. See [settings](/reference/settings).\n\n## Members\n\nInvite people by email.\n')
    z.writestr('acme-docs/reference/settings.mdx', '---\ntitle: Settings\n---\n\n<ParamField path="name" type="string" required>The project name.</ParamField>\n')
zpath = os.path.join(tempfile.mkdtemp(), 'acme-docs.zip')
open(zpath, 'wb').write(buf.getvalue())

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, accept_downloads=True)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # 1. Import the Mintlify repo
    p.keyboard.press('Control+k'); p.keyboard.type('>import'); p.keyboard.press('Enter')
    p.wait_for_selector('.h-import')
    check('the dialog names docs tools', 'Mintlify, Fumadocs and Docusaurus' in p.inner_text('.h-import'))
    p.locator('.h-import input[type=file]').set_input_files(zpath)
    p.wait_for_selector('.h-import-summary')
    summary = p.inner_text('.h-import-summary')
    check('detects a docs site', 'Docs site' in summary and '4 notes' in summary and '2 files' in summary, summary)
    check('the folder is called Docs', p.evaluate('document.activeElement.value') == 'Docs')
    if SHOTS: p.screenshot(path=f'{SHOTS}/docs-import.png')
    p.get_by_role('button', name='Import 4 notes').click()
    p.wait_for_timeout(800)
    landing = p.evaluate("__hatch.state.vault.read('Docs/index.md')")
    check('the home page is a landing that leads to the introduction', 'layout: home' in landing and '[[Introduction|Get started]]' in landing, landing)
    home = p.evaluate("__hatch.state.vault.read('Docs/1 Guides/1 Get started/Introduction.md')")
    check('links and cards come in as Hatch links', '[[Quickstart|quickstart]]' in home and '```cards' in home and 'link: "[[Projects]]"' in home, home)
    qs = p.evaluate("__hatch.state.vault.read('Docs/1 Guides/1 Get started/Quickstart.md')")
    check('steps and code groups become components', '```steps' in qs and '````tabs' in qs and '> [!tip]' in qs, qs)
    site = json.loads(p.evaluate("__hatch.state.vault.fs.readText('.hatch/site.json')"))
    check('the site settings come along', site.get('kind') == 'docs' and site.get('folders') == ['Docs'] and site.get('accent') == '#0E9F6E' and site.get('logo') == 'Docs/logo/light.svg' and site.get('tabs') is True and len(site.get('links', [])) == 2, site)

    # 2. Publish settings show them, and the site builds
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    docs = p.locator('section[aria-label="Docs"]')
    docs.wait_for()
    check('docs settings show the accent and links', docs.get_by_label('Accent color').input_value() == '#0E9F6E' and docs.get_by_label('Link 2 text').input_value() == 'Sign up')
    if SHOTS: docs.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/docs-settings.png')
    with p.expect_download() as dl:
        p.get_by_role('button', name='Download as .zip').click()
    out = tempfile.mkdtemp()
    zipfile.ZipFile(io.BytesIO(open(dl.value.path(), 'rb').read())).extractall(out)
    names = [os.path.relpath(os.path.join(d, f), out) for d, _, fs in os.walk(out) for f in fs]
    check('the site has pages, Markdown and llms-full.txt', 'index.html' in names and 'quickstart/index.html' in names and 'quickstart.md' in names and 'llms-full.txt' in names, sorted(names))
    check('no page errors in the app', not errors, errors)

    # 3. Read the site as a visitor
    server = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(SimpleHTTPRequestHandler, directory=out))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_port}/'
    vctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    vctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=base.rstrip('/'))
    v = vctx.new_page()
    verrors = []
    v.on('pageerror', lambda e: verrors.append(str(e)))
    v.goto(base + 'quickstart/'); v.wait_for_selector('.docs-top')
    check('the header has the logo, links and a button', v.locator('.brand img.logo').count() >= 1 and v.locator('.top-end a.top-icon[aria-label=GitHub]').count() == 1 and v.locator('.top-end a.btn.primary', has_text='Sign up').count() == 1)
    tabs = v.locator('.top-nav a')
    check('tabs for each section, none for the landing page the logo leads to', [t.strip() for t in tabs.all_inner_texts()] == ['Guides', 'Reference'], tabs.all_inner_texts())
    check('the current tab is marked', v.locator('.top-nav a[aria-current="true"]').inner_text().strip() == 'Guides')
    side = v.inner_text('.sidebar')
    check('the sidebar groups the tab’s pages', 'Get started' in side and 'Concepts' in side and 'Settings' not in side, side)
    check('the title and description lead the page', v.inner_text('.doc-title h1' if v.locator('.doc-title h1').count() else 'h1') == 'Quickstart' and 'Install Acme' in v.inner_text('.doc-lead'))
    check('steps, code group and on this page render', v.locator('.hb-steps .hb-step').count() == 2 and v.locator('.hb-codegroup:not([data-hb-sync="pm"])').count() == 1 and v.locator('nav.toc a').count() >= 2)
    check('step titles are in on this page', 'Get the CLI' in v.inner_text('nav.toc'), v.inner_text('nav.toc'))
    # On this page marks the last heading once the page can't scroll further (the same tracker as the app's outline)
    v.set_viewport_size({'width': 1360, 'height': 420})
    v.evaluate("scrollTo(0, document.scrollingElement.scrollHeight)")
    v.wait_for_timeout(300)
    marked = v.evaluate("(() => { const a = [...document.querySelectorAll('nav.toc a')]; return [a.findIndex((x) => x.getAttribute('aria-current') === 'location'), a.length] })()")
    check('at the end of the page on this page marks the last heading', marked[0] == marked[1] - 1, marked)
    v.evaluate("scrollTo(0, 0)")
    v.wait_for_timeout(300)
    check('at the top it marks the first', v.evaluate("[...document.querySelectorAll('nav.toc a')].findIndex((x) => x.getAttribute('aria-current') === 'location')") == 0)
    v.set_viewport_size({'width': 1360, 'height': 900})
    pm = v.locator('[data-hb-sync="pm"]')
    check('npm commands show for every package manager', pm.count() == 1 and [t.strip() for t in pm.locator('[role=tab]').all_inner_texts()] == ['pnpm', 'npm', 'yarn', 'bun'])
    pm.locator('[role=tab]', has_text='bun').click()
    v.reload(); v.wait_for_selector('.docs-top')
    check('the package manager pick is remembered', v.locator('[data-hb-sync="pm"] [role=tab][aria-selected="true"]').inner_text().strip() == 'bun' and 'bun add -g acme' in v.inner_text('[data-hb-sync="pm"] [role=tabpanel]:not([hidden])'))
    check('previous and next sit by the title', v.locator('.doc-tools .page-steps a.page-step').count() >= 1)
    accent = v.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--h-accent').trim().toLowerCase()")
    check('the accent color is used', accent == '#0e9f6e', accent)
    if SHOTS: v.screenshot(path=f'{SHOTS}/docs-page.png')

    # Search with ⌘K finds a section on another page
    v.keyboard.press('Control+k'); v.wait_for_selector('dialog.search[open]')
    v.keyboard.type('members'); v.wait_for_timeout(400)
    results = v.inner_text('dialog.search')
    check('search finds a section of a page', 'Members' in results and 'Projects' in results, results)
    v.keyboard.press('ArrowDown')
    opts = v.locator('dialog.search [role=option]')
    if opts.count() > 1:
        box = opts.nth(0).bounding_box(); v.mouse.move(box['x'] + 20, box['y'] + box['height'] / 2); v.wait_for_timeout(100)
    check('keys and the mouse share one highlight', v.locator('dialog.search [aria-selected="true"]').count() == 1)
    if SHOTS: v.screenshot(path=f'{SHOTS}/docs-search.png')
    v.keyboard.press('Escape'); v.keyboard.press('Escape')

    # Copy page puts the Markdown on the clipboard
    v.locator('[data-copy-page]').click(); v.wait_for_timeout(300)
    clip = v.evaluate('navigator.clipboard.readText()')
    check('copy page copies the Markdown', clip.startswith('# Quickstart') and '```steps' in clip and 'step: Get the CLI' in clip, clip[:200])
    check('it says it copied', 'Copied' in v.inner_text('.page-actions'))
    v.locator('.page-more').click(); v.wait_for_selector('#page-menu:popover-open')
    items = v.locator('#page-menu a:visible').all_inner_texts()
    check('the menu offers Markdown and AI chats', [i.strip() for i in items] == ['View as Markdown', 'Open in Claude', 'Open in ChatGPT'], items)
    if SHOTS: v.screenshot(path=f'{SHOTS}/docs-menu.png')
    v.keyboard.press('Escape')
    md = v.request.get(base + 'quickstart.md')
    check('the Markdown page is served', md.ok and md.text().startswith('# Quickstart'), md.status)

    # Next page, then the other tab
    v.locator('.pager a.next').click(); v.wait_for_load_state()
    check('next goes on in reading order', 'Projects' in v.inner_text('main h1'), v.url)
    v.locator('.top-nav a', has_text='Reference').click(); v.wait_for_load_state()
    check('the other tab has its own sidebar', 'Settings' in v.inner_text('.sidebar') and 'Quickstart' not in v.inner_text('.sidebar'))

    # Dark and phone
    dark = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, color_scheme='dark').new_page()
    dark.goto(base + 'quickstart/'); dark.wait_for_selector('.docs-top')
    v.locator('[data-theme-toggle]').click()
    flipped = v.evaluate('document.documentElement.dataset.theme')
    v.reload(); v.wait_for_selector('.docs-top')
    check('the light and dark switch flips the look and is remembered', flipped == 'dark' and v.evaluate('document.documentElement.dataset.theme') == 'dark' and v.evaluate("getComputedStyle(document.body).colorScheme") == 'dark', flipped)
    v.goto(base); v.wait_for_selector('.docs-hero')
    check('the home page is a landing with a way in and the sections', v.locator('.docs-hero a.btn', has_text='Get started').count() == 1 and v.locator('.docs-index h2 a').count() >= 2 and v.locator('nav.sidebar').count() == 0)
    if SHOTS: v.screenshot(path=f'{SHOTS}/docs-home.png')
    check('dark mode uses the dark logo', dark.locator('.brand img.logo-dark').is_visible() if dark.locator('.brand img.logo-dark').count() else False)
    if SHOTS: dark.screenshot(path=f'{SHOTS}/docs-dark.png')
    phone = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True).new_page()
    phone.goto(base + 'quickstart/'); phone.wait_for_selector('.docs-top')
    wide = phone.evaluate('document.documentElement.scrollWidth')
    check('nothing scrolls sideways on a phone', wide <= 390, wide)
    nxt = phone.evaluate("""(() => { const a = document.querySelector('.pager a.next'); if (!a) return null; const card = a.getBoundingClientRect(), label = a.querySelector('small').getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(a.lastChild); const title = r.getBoundingClientRect(); return [Math.round(card.right - label.right), Math.round(card.right - title.right)] })()""")
    check('on a phone the Next card lines its label and title up on the right', nxt and abs(nxt[0] - nxt[1]) <= 2, nxt)
    head = phone.evaluate("(() => { const t = document.querySelector('.docs-top'); return [getComputedStyle(t.querySelector('.top-nav')).display, Math.round(t.getBoundingClientRect().height)] })()")
    check('on a phone the header is one row, its tabs in the page list', head == ['none', 56], head)
    phone.mouse.wheel(0, 800); phone.wait_for_timeout(100)
    phone.locator('.menu-open').click(); phone.wait_for_selector('#docs-menu:popover-open')
    check('the page list opens from the header on a phone, after scrolling', phone.locator('#docs-menu a', has_text='Projects').is_visible())
    if SHOTS: phone.screenshot(path=f'{SHOTS}/docs-phone.png')
    check('no page errors on the site', not verrors, verrors)
    server.shutdown()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
