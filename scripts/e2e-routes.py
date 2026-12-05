"""What's open is in the address: notes, headings, settings pages, as clean paths. Back and Forward are the browser's.
Old hash links still open, and a feature's own query state (@hatch/url-state) shares the history.
Also the Sites button at the top left.

Usage: python3 scripts/e2e-routes.py <url> [screenshot dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

base = sys.argv[1].rstrip('/')
url = base + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

def wait_true(p, expr, ms=5000):
    try:
        p.wait_for_function(expr, timeout=ms)
        return True
    except Exception:
        return False

active = lambda p: p.evaluate('__hatch.state.activePath')
# The app's address: the path, its query without the ?e2e flag, and the fragment
ADDR = "(location.pathname + location.search.replace(/([?&])e2e(=[^&]*)?(&|$)/, (m, a, b, c) => (c ? a : '')).replace(/[?&]$/, '') + location.hash)"
addr = lambda p: p.evaluate(ADDR)
def at(p, want, ms=5000):
    return wait_true(p, f"{ADDR} === {want!r}", ms)
def link(address):
    """A link to an address in the app, with the ?e2e flag"""
    path, _, frag = address.partition('#')
    return base + path + ('&' if '?' in path else '?') + 'e2e' + (('#' + frag) if frag else '')
CABIN = '/Projects/Cabin'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')

    # -- the address follows the open note ------------------------------------------
    check('the first note is in the address, without .md', at(p, '/Welcome'), addr(p))
    check('test flags stay in the query', 'e2e' in p.evaluate('location.search'), p.url)
    check('with nowhere to go, Back is off', p.get_by_role('button', name='Back', exact=True).is_disabled())
    start_len = p.evaluate('history.length')
    p.evaluate("__hatch.open('Projects/Cabin.md')")
    check('opening a note changes the address', at(p, CABIN), addr(p))
    check('and adds one history entry', p.evaluate('history.length') == start_len + 1)
    p.evaluate("__hatch.open('Reading/Red Rising.md')")
    check('spaces read as dashes', at(p, '/Reading/Red-Rising'), addr(p))
    # Let the note finish loading before leaving the editor for a canvas
    wait_true(p, "document.querySelector('.h-editor h1')?.textContent.includes('Red Rising')")
    p.evaluate("__hatch.open('Projects/Cabin board.canvas')")
    check('a canvas keeps its extension', at(p, '/Projects/Cabin-board.canvas'), addr(p))
    p.wait_for_selector('.h-canvas')

    # -- typing does not add entries ---------------------------------------------------
    p.evaluate("__hatch.open('Projects/Solar sizing.md')")
    p.wait_for_selector('.h-editor h1')
    n = p.evaluate('history.length')
    p.click('.h-editor h1'); p.keyboard.press('Control+End'); p.keyboard.type(' More words here.')
    p.mouse.wheel(0, 400); p.wait_for_timeout(700)
    check('typing and scrolling add no history entries', p.evaluate('history.length') == n and addr(p) == '/Projects/Solar-sizing', addr(p))

    # -- back and forward ---------------------------------------------------------------
    p.go_back()
    check('browser Back opens the canvas again', wait_true(p, "__hatch.state.activePath === 'Projects/Cabin board.canvas'"), active(p))
    p.go_back()
    check('and again, the note before it', wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md'") and wait_true(p, "document.querySelector('.h-editor h1')?.textContent.includes('Red Rising')"), active(p))
    p.get_by_role('button', name='Back', exact=True).click()
    check('the Back button is the same history', wait_true(p, "__hatch.state.activePath === 'Projects/Cabin.md'") and at(p, CABIN), f'{active(p)} {addr(p)}')
    check('Forward is on after going back', p.get_by_role('button', name='Forward', exact=True).is_enabled())
    p.go_forward()
    check('browser Forward moves ahead', wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md'"), active(p))
    p.get_by_role('button', name='Forward', exact=True).click()
    check('the Forward button too', wait_true(p, "__hatch.state.activePath === 'Projects/Cabin board.canvas'"), active(p))
    p.evaluate('__hatch.goBack()'); wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md'")
    p.evaluate("__hatch.open('Welcome.md')")
    check('opening a note after going back drops what was ahead', at(p, '/Welcome') and wait_true(p, '__hatch.state.forward.length === 0') and p.get_by_role('button', name='Forward', exact=True).is_disabled())
    p.keyboard.press('Control+Alt+ArrowLeft')
    check('the Back hotkey works', wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md'"), active(p))

    # -- reload ------------------------------------------------------------------------------
    p.evaluate("__hatch.open('Projects/Cabin.md')"); at(p, CABIN)
    p.reload(); p.wait_for_selector('.h-editor h1')
    check('a reload opens the same note', wait_true(p, "__hatch.state.activePath === 'Projects/Cabin.md'") and addr(p) == CABIN, f'{active(p)} {addr(p)}')
    check('and keeps the history', p.get_by_role('button', name='Back', exact=True).is_enabled())
    p.go_back()
    check('Back still works after a reload', wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md'"), active(p))

    # -- a feature's own state in the query (@hatch/url-state) ----------------------------------
    n = p.evaluate('__hatch.state.back.length')
    p.evaluate("__hatch.url.set('view', { parse: (s) => s, serialize: (s) => s, eq: (a, b) => a === b, options: {} }, 'board', { history: 'push' })")
    check('a feature can push its own state', at(p, '/Reading/Red-Rising?view=board') and p.evaluate('__hatch.state.back.length') == n + 1, addr(p))
    p.evaluate("__hatch.togglePanel('outline:outline')")
    check('the route and the feature share the query', at(p, '/Reading/Red-Rising?panel=outline&view=board'), addr(p))
    p.evaluate("__hatch.togglePanel('outline:outline')"); at(p, '/Reading/Red-Rising?view=board')
    p.go_back()
    check('Back undoes the feature push, on the same note', at(p, '/Reading/Red-Rising') and active(p) == 'Reading/Red Rising.md', addr(p))
    p.go_forward()
    check('and Forward brings it back', at(p, '/Reading/Red-Rising?view=board'), addr(p))
    p.evaluate("__hatch.open('Welcome.md')")
    check('a new page starts without it', at(p, '/Welcome'), addr(p))

    # -- rename and delete ---------------------------------------------------------------------
    p.evaluate("__hatch.state.vault.write('Scratch.md', '# Scratch\\n').then(() => __hatch.open('Scratch.md'))")
    at(p, '/Scratch')
    p.evaluate("__hatch.renameNote('Scratch.md', 'Scratch two')")
    check('renaming the open note fixes the address', at(p, '/Scratch-two'), addr(p))
    p.evaluate("__hatch.open('Welcome.md')"); at(p, '/Welcome')
    p.evaluate("__hatch.renameNote('Scratch two.md', 'Scratch three')"); p.wait_for_timeout(300)
    p.go_back()
    check('Back finds a note that was renamed since', wait_true(p, "__hatch.state.activePath === 'Scratch three.md'") and at(p, '/Scratch-three'), f'{active(p)} {addr(p)}')
    p.evaluate("__hatch.open('Welcome.md')"); at(p, '/Welcome')
    p.evaluate("__hatch.deleteNote('Scratch three.md')"); p.wait_for_timeout(300)
    p.go_back()
    check('Back steps over a note that was deleted', wait_true(p, "__hatch.state.activePath === 'Reading/Red Rising.md' && !__hatch.state.notFound"), f'{active(p)} {addr(p)}')

    # -- deep links -----------------------------------------------------------------------------
    q = ctx.new_page()
    q.on('pageerror', lambda e: errors.append(str(e)))
    q.goto(link('/Reading/Red-Rising'))
    q.wait_for_selector('.h-editor h1')
    check('a pasted link opens that note (the server answers any path)', wait_true(q, "__hatch.state.activePath === 'Reading/Red Rising.md'") and wait_true(q, "document.querySelector('.h-editor h1')?.textContent.includes('Red Rising')"), active(q))
    q.goto(link('/reading/red-rising'))
    q.wait_for_selector('.h-editor h1')
    check('a link typed in any case works and is tidied', wait_true(q, "__hatch.state.activePath === 'Reading/Red Rising.md'") and at(q, '/Reading/Red-Rising'), addr(q))
    q.goto(base + '/?e2e#/note/Reading/Red%20Rising.md?panel=outline:outline')
    q.wait_for_selector('.h-editor h1')
    check('an old hash link opens the note and becomes the new address', wait_true(q, "__hatch.state.activePath === 'Reading/Red Rising.md' && __hatch.state.panel === 'outline:outline'") and at(q, '/Reading/Red-Rising?panel=outline'), addr(q))
    check('with the test flag kept', 'e2e' in q.evaluate('location.search'), q.url)
    q.evaluate("__hatch.togglePanel('outline:outline')")
    q.goto(link('/Projects/Cabin.md'))
    q.wait_for_selector('.h-editor h1')
    check('a link with .md works and is tidied', wait_true(q, "__hatch.state.activePath === 'Projects/Cabin.md'") and at(q, CABIN), addr(q))
    heading = q.evaluate("(() => { const hs = [...document.querySelectorAll('.h-editor h2')]; return hs.length ? hs[hs.length - 1].textContent : null })()")
    if heading:
        slug = q.evaluate("t => t.toLowerCase().replace(/[^\\p{L}\\p{N}\\s-]/gu, '').trim().replace(/[\\s-]+/g, '-')", heading)
        q.set_viewport_size({'width': 1280, 'height': 420})
        q.goto(link(CABIN + '#' + slug))
        q.wait_for_selector('.h-editor h2')
        check('a link to a heading scrolls to it', wait_true(q, "(() => { const hs = [...document.querySelectorAll('.h-editor h2')]; const r = hs[hs.length - 1].getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight })()"), slug)
        check('and the heading stays in the address', addr(q) == CABIN + '#' + slug, addr(q))
        n = q.evaluate('history.length')
        q.evaluate("__hatch.openLink('Cabin#' + " + repr(heading) + ")"); q.wait_for_timeout(300)
        check('moving to a heading replaces the entry', q.evaluate('history.length') == n)
        # The outline panel: clicking a heading puts it in the address too
        q.evaluate("__hatch.router.heading(null)")
        check('the address can drop its heading', addr(q) == CABIN, addr(q))
        q.evaluate("__hatch.state.panel === 'outline:outline' || __hatch.togglePanel('outline:outline')")
        q.wait_for_selector('.h-outline-item')
        q.locator('.h-outline-item', has_text=heading).last.click()
        check('clicking a heading in the outline puts it in the address', at(q, f'{CABIN}?panel=outline#{slug}'), addr(q))
        check('without adding a history entry', q.evaluate('history.length') == n)
        # The open panel is part of each entry: Back brings back the one that was open there
        q.evaluate("__hatch.open('Welcome.md')"); wait_true(q, "__hatch.state.activePath === 'Welcome.md'")
        q.evaluate("__hatch.togglePanel('outline:outline')")
        check('closing the panel takes it out of the address', at(q, '/Welcome'), addr(q))
        q.go_back()
        check('Back brings back the panel that was open there', wait_true(q, "__hatch.state.activePath === 'Projects/Cabin.md' && __hatch.state.panel === 'outline:outline'"), f'{active(q)} {addr(q)}')
        q.evaluate("__hatch.togglePanel('outline:outline')")
        q.set_viewport_size({'width': 1280, 'height': 800})
    else:
        check('the demo note has a heading to link to', False)

    # The skip link is a plain #anchor, not a page
    q.goto(link('/Welcome')); q.wait_for_selector('.h-editor h1')
    q.evaluate("location.hash = 'h-main'")
    check('a plain #anchor leaves the note open and the address tidy', wait_true(q, "location.hash === ''") and active(q) == 'Welcome.md', addr(q))
    # A link opened inside the app, as a deep link from the OS would be
    q.evaluate(f"__hatch.router.address.open({CABIN!r})")
    check('opening an address from outside opens the note', wait_true(q, "__hatch.state.activePath === 'Projects/Cabin.md'"), active(q))
    q.go_back()
    check('and Back returns from it', wait_true(q, "__hatch.state.activePath === 'Welcome.md'"), active(q))

    # A note this vault doesn't have
    q.goto(link('/Nowhere/Missing-note'))
    q.wait_for_selector('.h-notfound')
    text = q.inner_text('.h-notfound')
    check('a link to a missing note says so, with the path', 'Nowhere/Missing-note.md' in text and 'isn’t in' in text, text)
    check('the missing note keeps its address', addr(q) == '/Nowhere/Missing-note', addr(q))
    check('the vault is still there to browse', q.locator('#h-sidebar').count() == 1 and q.evaluate('__hatch.state.vault.allNotes().length') > 3)
    if SHOTS: q.screenshot(path=f'{SHOTS}/routes-notfound.png')
    q.evaluate("__hatch.state.vault.write('Nowhere/Missing note.md', '# Found\\n')")
    check('it opens once the note exists, under its readable name', wait_true(q, "__hatch.state.activePath === 'Nowhere/Missing note.md' && !document.querySelector('.h-notfound')"), active(q))
    q.evaluate("__hatch.deleteNote('Nowhere/Missing note.md')")
    q.goto(base + '/..%2F..%2Fetc/passwd?e2e'); q.wait_for_selector('.h-editor h1')
    check('a path that leaves the vault is ignored', q.locator('.h-notfound').count() == 0 and active(q) is not None)

    # A link to a note that was renamed, then had its folder renamed, since the link was made
    q.goto(link('/Welcome')); q.wait_for_selector('.h-editor h1')
    moved = q.evaluate("""(async () => { const v = __hatch.state.vault
      await v.write('Old place R/Shed.md', '# Shed\\n')
      await __hatch.renameNote('Old place R/Shed.md', 'Garden shed')
      await __hatch.renameFolder('Old place R', 'New place R')
      await v.moveLog.settled()
      return v.has('New place R/Garden shed.md') })()""")
    check('renaming a note and then its folder', moved)
    q.goto(link('/Old-place-R/Shed?panel=outline'))
    q.wait_for_selector('.h-editor h1')
    check('an old link to a renamed and moved note opens it where it is now', wait_true(q, "__hatch.state.activePath === 'New place R/Garden shed.md' && !document.querySelector('.h-notfound')"), active(q))
    check('and the address says where it is, keeping the panel', at(q, '/New-place-R/Garden-shed?panel=outline'), addr(q))
    check('the move log is a hidden file, notes untouched', q.evaluate("__hatch.state.vault.fs.readText('.hatch/moves.jsonl').then((t) => t.trim().split('\\n').length)") >= 2 and q.evaluate("__hatch.state.vault.read('New place R/Garden shed.md')") == '# Shed\n')
    check('Copy link gives the readable address, with the panel and without test flags', q.evaluate('__hatch.router.url()') == base + '/New-place-R/Garden-shed?panel=outline', q.evaluate('__hatch.router.url()'))
    q.evaluate("__hatch.platform.shareLink = (a) => 'hatch://open' + a")
    check('the apps copy a link that opens the note in the app', q.evaluate('__hatch.router.url()') == 'hatch://open/New-place-R/Garden-shed?panel=outline', q.evaluate('__hatch.router.url()'))
    q.evaluate("delete __hatch.platform.shareLink")
    q.evaluate("__hatch.state.panel && __hatch.togglePanel(__hatch.state.panel)")
    # A new note with the old name wins over the log
    q.evaluate("__hatch.state.vault.write('Old place R/Shed.md', '# New shed\\n')")
    wait_true(q, "__hatch.state.vault.has('Old place R/Shed.md')")
    q.goto(link('/Old-place-R/Shed')); q.wait_for_selector('.h-editor h1')
    check('a note that has the old name again wins', wait_true(q, "__hatch.state.activePath === 'Old place R/Shed.md'"), active(q))
    q.evaluate("__hatch.deleteNote('Old place R/Shed.md').then(() => __hatch.deleteNote('New place R/Garden shed.md'))"); q.wait_for_timeout(300)

    # -- settings --------------------------------------------------------------------------------
    q.goto(link('/Welcome')); q.wait_for_selector('.h-editor h1')
    n = q.evaluate('history.length')
    q.evaluate("__hatch.openSettings('editor')")
    check('the settings page is in the address', at(q, '/settings/editor'), addr(q))
    check('the tab title names what is open', q.evaluate('document.title') == 'Settings – Hatch', q.evaluate('document.title'))
    q.get_by_role('tab', name='Hotkeys').click()
    check('changing the page changes the address', at(q, '/settings/hotkeys'), addr(q))
    q.keyboard.press('Escape')
    check('the tab title names the note', wait_true(q, "document.title === 'Welcome – Hatch'"), q.evaluate('document.title'))
    check('closing settings puts the note back', wait_true(q, "location.pathname === '/Welcome' && !__hatch.state.settingsOpen"), addr(q))
    # Back with settings open closes them and stays on the note under them
    q.evaluate("__hatch.openSettings('editor')")
    check('settings opened over a note get their own entry', wait_true(q, "location.pathname === '/settings/editor'") and q.evaluate('history.length') == n + 1, q.evaluate('history.length'))
    q.go_back()
    check('Back closes settings and stays on the note', wait_true(q, "location.pathname === '/Welcome' && !__hatch.state.settingsOpen"), addr(q))
    q.goto(link('/settings/appearance'))
    q.wait_for_selector('dialog[open].h-settings, .h-settings[open]')
    check('a link to settings opens that page', wait_true(q, "__hatch.state.settingsOpen && __hatch.state.settingsTab === 'appearance'") and q.get_by_role('tab', name='Appearance').get_attribute('aria-selected') == 'true')
    q.reload(); q.wait_for_selector('.h-settings[open]')
    check('a reload keeps settings open', q.evaluate('__hatch.state.settingsOpen') and addr(q) == '/settings/appearance', addr(q))
    q.keyboard.press('Escape')
    check('with a note underneath', wait_true(q, f"!{ADDR}.startsWith('/settings') && {ADDR} !== '/'"), addr(q))
    q.goto(link('/settings/nonsense'))
    q.wait_for_selector('.h-settings[open]')
    check('a settings page that does not exist shows the first and says so in the address', wait_true(q, f"{ADDR} === '/settings/appearance'"), addr(q))
    q.keyboard.press('Escape')
    q.goto(link('/search?q=cabin'))
    check('a search link opens search with the words', wait_true(q, "__hatch.state.paletteOpen && __hatch.state.paletteQuery === 'cabin'"))
    q.close()

    # A link to a settings page opens that page on a phone too, not the list of pages
    ph = b.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    ph.goto(link('/settings/editor')); ph.wait_for_selector('.h-settings[open]')
    check('a settings link opens that page on a phone', wait_true(ph, "document.querySelector('.h-settings-layout')?.classList.contains('page-open')"))
    ph.close()

    # -- the kit page still loads ---------------------------------------------------------------------
    k = ctx.new_page()
    k.goto(base + '/?kit'); k.wait_for_selector('.h-kit-section')
    check('?kit still shows the kit', k.locator('.h-kit-section').count() > 3 and k.evaluate('location.hash') == '')
    k.close()

    # -- the sites button ------------------------------------------------------------------------------
    s = ctx.new_page()
    s.on('pageerror', lambda e: errors.append(str(e)))
    s.goto(url); s.wait_for_selector('.h-editor h1')
    btn = s.get_by_role('button', name='Sites', exact=True)
    check('the Sites button is at the top left of the sidebar, and only there', s.evaluate("document.querySelector('.h-sidebar-top button')?.getAttribute('aria-label') === 'Sites' && document.querySelectorAll('button[aria-label=\"Sites\"]').length === 1 && !document.querySelector('.h-topbar-left button[aria-label=\"Sites\"]')"))
    s.evaluate('__hatch.toggleSidebar(false)')
    check('with the sidebar hidden it moves to the top bar, after the sidebar toggle', wait_true(s, "[...document.querySelectorAll('.h-topbar-left button')].map((b) => b.getAttribute('aria-label')).join().startsWith('Sidebar,Sites') && document.querySelectorAll('button[aria-label=\"Sites\"]').length === 1"))
    s.evaluate('__hatch.toggleSidebar(true)'); s.wait_for_selector('.h-sidebar-top button[aria-label="Sites"]')
    btn.focus(); s.keyboard.press('Enter')
    s.wait_for_selector('.h-sites')
    check('it opens a labelled popover', s.get_by_role('dialog', name='Sites').count() == 1 and btn.get_attribute('aria-expanded') == 'true')
    check('with no sites, it explains what a site is', wait_true(s, "document.querySelector('.h-sites-empty')?.textContent.includes('turns the notes you pick into a website')"), s.inner_text('.h-sites'))
    check('focus lands on the first action', wait_true(s, "document.activeElement?.textContent.trim() === 'New site'"), s.evaluate('document.activeElement?.outerHTML'))
    if SHOTS: s.wait_for_timeout(250); s.screenshot(path=f'{SHOTS}/routes-sites-empty.png')
    s.keyboard.press('Escape')
    check('Escape closes it and focus returns to the button', s.locator('.h-sites').count() == 0 and s.evaluate("document.activeElement?.getAttribute('aria-label')") == 'Sites')
    btn.click(); s.get_by_role('button', name='New site').click()
    check('New site opens the publish settings', wait_true(s, "__hatch.state.settingsOpen && __hatch.state.settingsTab === 'publish' && location.pathname === '/settings/publish'"), s.url)
    # Changing anything there saves the site's settings in the vault
    s.locator('.h-publish').get_by_label('Title', exact=True).fill('Cabin notes'); s.wait_for_timeout(300)
    s.keyboard.press('Escape')
    btn.click(); s.wait_for_selector('.h-sites-row')
    row = s.inner_text('.h-sites-row')
    check('a site set up in this vault is listed with its kind', 'Cabin notes' in row and 'Docs' in row and 'Not published yet' in row, row)
    check('one site per vault: it says how to start another', 'already has a site' in s.inner_text('.h-sites-foot') and s.get_by_role('button', name='New site').count() == 0, s.inner_text('.h-sites-foot'))
    s.keyboard.press('Home')
    check('arrow keys move through the rows', s.evaluate("document.activeElement?.classList.contains('h-sites-row')"))
    if SHOTS: s.wait_for_timeout(250); s.screenshot(path=f'{SHOTS}/routes-sites.png')
    s.keyboard.press('Enter')
    check('a site opens its settings', wait_true(s, "__hatch.state.settingsOpen && __hatch.state.settingsTab === 'publish'"))
    s.keyboard.press('Escape')
    s.evaluate("__hatch.state.vault.fs.remove ? __hatch.state.vault.fs.remove('.hatch/site.json') : null")

    # Phone width: the popover fits the screen
    s.set_viewport_size({'width': 390, 'height': 800}); s.evaluate('__hatch.toggleSidebar(false)'); s.wait_for_timeout(300)
    s.get_by_role('button', name='Sites', exact=True).click(); s.wait_for_selector('.h-sites')
    box = s.locator('.h-sites').bounding_box()
    check('on a phone the popover stays on screen', box['x'] >= 0 and box['x'] + box['width'] <= 390, str(box))
    if SHOTS: s.wait_for_timeout(250); s.screenshot(path=f'{SHOTS}/routes-sites-phone.png')
    s.close()

    check('no page errors', not errors, '; '.join(errors[:3]))
    b.close()

print(f"\n{len(failures)} failed" if failures else '\nall passed')
sys.exit(1 if failures else 0)
