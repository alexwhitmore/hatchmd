"""Wiki (apps/wiki), the team wiki built on Hatch's packages: collections and
nested pages in the sidebar, a draft page written and published, a star, a
move (links follow), a drag in the tree, archive and the trash and back,
search with filters, and a page from a template, every change landing as a
note in the vault.

Builds the wiki on its own and serves it, so the Hatch web build the other
suites get is not used.

Usage: python3 scripts/e2e-wiki.py [<url, ignored>] [<screenshot dir>]
"""
import functools
import http.server
import socket
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
SHOTS = Path(sys.argv[2]) if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

out = Path(tempfile.mkdtemp(prefix='hatch-wiki-'))
subprocess.run(['npx', 'vite', 'build', '--outDir', str(out), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/wiki', check=True)
with socket.socket() as s:
    s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
class AppHandler(http.server.SimpleHTTPRequestHandler):
    """Files as they are; any other address gets the app's page, as a real host serves it (/doc/Engineering...)"""
    def log_message(self, *a): pass
    def send_head(self):
        if not Path(self.translate_path(self.path)).exists():
            self.path = '/index.html'
        return super().send_head()
handler = functools.partial(AppHandler, directory=str(out))
server = http.server.ThreadingHTTPServer(('127.0.0.1', port), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{port}/'

# Reads a note from the vault the app keeps in the browser (OPFS), the way an agent would read the folder
READ = """async (path) => {
  let dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')).getDirectoryHandle('default')
  const parts = path.split('/')
  try {
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p)
    return await (await (await dir.getFileHandle(parts.at(-1))).getFile()).text()
  } catch { return null }
}"""

def shot(p, name):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        p.screenshot(path=str(SHOTS / f'{name}.png'))

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=2 if SHOTS else 1)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.t-sidebar')
    note = lambda path: p.evaluate(READ, path)
    def wait_note(path, test):
        """Wait until the note's text passes `test` (a JS function of the text), as saving lags typing a moment"""
        for _ in range(50):
            if p.evaluate(f'(t) => ({test})(t)', note(path)): return
            p.wait_for_timeout(100)

    who = p.get_by_role('dialog', name='Who are you?')
    who.wait_for()
    check('the first visit asks who you are, and agents are not offered', who.get_by_role('button', name='Agent').count() == 0)
    who.get_by_role('button', name='Alex').click()
    who.wait_for(state='hidden')

    side = p.get_by_role('navigation', name='Wiki')
    check('the sidebar lists the collections in the guide note order', [x.strip() for x in side.locator('.w-collection > .w-row-wrap .h-tree-label').all_inner_texts()] == ['Handbook', 'Engineering', 'Product'])
    check('home lists recently updated pages, not other people’s drafts', p.get_by_role('link', name='Customer interviews').count() >= 1 and p.get_by_role('main').get_by_role('link', name='On-call notes').count() == 0)
    check('archived pages are out of the tree', side.get_by_role('link', name='Old expenses policy').count() == 0)
    shot(p, 'wiki-home')

    # -- a collection and a nested page
    side.get_by_role('link', name='Engineering').click()
    p.wait_for_url('**/c/engineering')
    check('a collection page lists its pages in order', [x.strip() for x in p.locator('#w-pages ~ ul .t-row-title, section[aria-labelledby=w-pages] .t-row-title').all_inner_texts()][:3] == ['Laptop setup', 'Architecture', 'Release process'])
    side.get_by_role('button', name='Unfold Engineering').click() if side.get_by_role('button', name='Unfold Engineering').count() else None
    side.get_by_role('link', name='Architecture').click()
    p.wait_for_url('**/doc/engineering/architecture')
    p.wait_for_selector('.t-editor .ProseMirror')
    check('a page opens with its text in the Hatch editor', 'packages over one vault' in p.locator('.t-editor').inner_text())
    check('its sub-pages unfold in the tree', side.get_by_role('link', name='Sync').count() == 1)
    side.get_by_role('link', name='Sync').click()
    p.wait_for_url('**/doc/engineering/architecture/sync')
    check('breadcrumbs show the collection and the parent page', p.get_by_role('navigation', name='Breadcrumbs').inner_text().replace('\n', ' ').split() [-3:] == ['Engineering', '/', 'Architecture'] or 'Architecture' in p.get_by_role('navigation', name='Breadcrumbs').inner_text())
    shot(p, 'wiki-page')

    # -- a new page: a draft until published
    p.get_by_role('button', name='New page in Engineering').click(force=True)
    p.wait_for_url('**/doc/engineering/untitled')
    title = p.get_by_role('textbox', name='Title')
    check('a new page opens with its title ready to type over', p.evaluate("document.activeElement?.classList.contains('t-title')"))
    title.fill('Testing guide'); title.press('Enter')
    p.wait_for_url('**/doc/engineering/testing-guide')
    p.wait_for_selector('.t-editor .ProseMirror')
    p.locator('.t-editor .ProseMirror').click()
    p.keyboard.type('Run the tests before you merge. See [[Release process')
    p.keyboard.press('Enter')
    wait_note('Engineering/Testing guide.md', "(t) => t && t.includes('Run the tests') && t.includes('status: draft')")
    text = note('Engineering/Testing guide.md')
    check('a new page is a draft, written by you, saved as you type', 'status: draft' in text and 'createdBy: Alex' in text and 'Run the tests' in text, text)
    check('a [[link]] picked from the menu goes in the text', '[[Release process]]' in text, text)
    check('a draft shows Publish', p.get_by_role('button', name='Publish').count() == 1)
    shot(p, 'wiki-draft')
    p.get_by_role('button', name='Publish').click()
    wait_note('Engineering/Testing guide.md', "(t) => t && !t.includes('status: draft')")
    p.get_by_role('button', name='Publish').wait_for(state='detached', timeout=5000)
    check('Publish takes the draft mark off', p.get_by_role('button', name='Publish').count() == 0)

    # -- a star
    p.get_by_role('button', name='Star', exact=True).click()
    side.get_by_role('region', name='Starred').wait_for()
    check('a starred page shows under Starred in the sidebar', side.get_by_role('region', name='Starred').get_by_role('link', name='Testing guide').count() == 1)

    # -- move under another page: links follow
    p.get_by_role('button', name='Page actions').click()
    p.get_by_role('menuitem', name='Move', exact=True).click()
    dlg = p.get_by_role('dialog', name='Move "Testing guide"')
    dlg.get_by_role('radio', name='Release process').click()
    dlg.get_by_role('button', name='Move').click()
    p.wait_for_url('**/doc/engineering/release-process/testing-guide')
    check('a moved page keeps its text in its new place', note('Engineering/Release process/Testing guide.md') is not None and note('Engineering/Testing guide.md') is None)
    check('a star follows the move', side.get_by_role('region', name='Starred').get_by_role('link', name='Testing guide').count() == 1)

    # -- drag in the tree: Time off above Welcome
    side.get_by_role('link', name='Handbook').click()
    p.wait_for_url('**/c/handbook')
    if side.get_by_role('button', name='Unfold Handbook').count():
        side.get_by_role('button', name='Unfold Handbook').click()
    src = side.locator('.w-row-wrap', has=p.get_by_role('link', name='Time off', exact=True))
    dst = side.locator('.w-row-wrap', has=p.get_by_role('link', name='Welcome', exact=True))
    box = dst.bounding_box()
    src.drag_to(dst, target_position={'x': 40, 'y': 2})
    p.wait_for_function("() => [...document.querySelectorAll('section[aria-labelledby=w-pages] .t-row-title')].map(e => e.textContent)[0] === 'Time off'", timeout=5000)
    check('dragging a page above another puts it there, for everyone (order in its properties)', 'order: -1' in (note('Handbook/Time off.md') or ''), note('Handbook/Time off.md'))
    check('a drag writes only the page that moved', 'order: 0' in (note('Handbook/Welcome.md') or ''))
    # The same without a mouse: Move down in the page's menu
    side.get_by_role('link', name='Time off').click()
    p.wait_for_url('**/doc/handbook/time-off')
    p.get_by_role('button', name='Page actions').click()
    p.get_by_role('menuitem', name='Move down').click()
    p.wait_for_function("() => [...document.querySelectorAll('.w-collection .h-tree-label')].map(e => e.textContent).join(',').includes('Welcome,Time off')", timeout=5000)
    check('Move down in the page menu moves it one place, for keyboards and touch', True)
    side.get_by_role('button', name='Fold Handbook').click()
    check('the open page’s collection can still be folded', side.get_by_role('link', name='Welcome').count() == 0)
    side.get_by_role('button', name='Unfold Handbook').click()

    # -- archive and back
    side.get_by_role('link', name='How we work').click()
    p.wait_for_url('**/doc/handbook/how-we-work')
    p.get_by_role('button', name='Page actions').click()
    p.get_by_role('menuitem', name='Archive').click()
    p.get_by_role('status').filter(has_text='Archived on').wait_for()
    check('an archived page leaves the tree and says so', side.get_by_role('link', name='How we work').count() == 0)
    side.get_by_role('link', name='Archive').click()
    p.get_by_role('main').get_by_role('button', name='Restore').first.wait_for()
    check('the archive lists it', p.get_by_role('main').get_by_role('link', name='How we work').count() == 1)
    p.get_by_role('main').locator('.w-list-row', has_text='How we work').get_by_role('button', name='Restore').click()
    side.get_by_role('link', name='How we work').wait_for()
    check('restored from the archive, it is back in the tree', True)

    # -- the trash and back, with its sub-pages
    side.get_by_role('link', name='Architecture').click()
    p.wait_for_url('**/doc/engineering/architecture')
    p.get_by_role('button', name='Page actions').click()
    p.get_by_role('menuitem', name='Delete').click()
    p.wait_for_url('**/c/engineering')
    check('a deleted page leaves the vault folder and the tree', note('Engineering/Architecture.md') is None and side.get_by_role('link', name='Architecture').count() == 0)
    side.get_by_role('link', name='Trash').click()
    row = p.get_by_role('main').locator('.w-list-row', has_text='Architecture')
    row.wait_for()
    check('the trash lists it with the pages inside it', '2 pages inside' in row.inner_text(), row.inner_text())
    shot(p, 'wiki-trash')
    row.get_by_role('button', name='Restore').click()
    p.wait_for_url('**/doc/engineering/architecture')
    check('restored from the trash, it is back where it was with its pages', note('Engineering/Architecture/Sync.md') is not None)

    # -- search
    p.keyboard.press('Control+k')
    p.wait_for_url('**/search')
    p.locator('#w-search-field').fill('laptop')
    p.wait_for_url('**/search?q=laptop')
    p.get_by_role('option').first.wait_for()
    check('search finds pages by their text, and the query is in the address', p.locator('.t-hit-title', has_text='Laptop setup').count() == 1)
    p.get_by_role('main').get_by_role('combobox', name='Collection').or_(p.get_by_role('main').get_by_role('button', name='Collection', exact=True)).first.click()
    p.get_by_role('option', name='Product').click()
    p.wait_for_url('**in=Product**')
    check('a collection filter narrows it', p.locator('.t-hit-title', has_text='Laptop setup').count() == 0)
    shot(p, 'wiki-search')

    # -- a page from a template
    side.get_by_role('link', name='Templates').click()
    p.get_by_role('main').locator('.w-list-row', has_text='Meeting notes').get_by_role('button', name='Use').click()
    dlg = p.get_by_role('dialog', name='New page from template')
    dlg.get_by_role('radio', name='Product').click()
    dlg.get_by_role('button', name='Create').click()
    p.wait_for_url('**/doc/product/untitled')
    p.wait_for_selector('.t-editor .ProseMirror')
    text = note('Product/Untitled.md') or ''
    check('a page from a template has its text filled in (author)', 'Alex' in text and 'Attendees' in text and 'status: draft' in text, text)

    # -- comments and @mentions
    # An old address with the real names still opens the page, at its clean address
    p.goto(URL + 'doc/Engineering/Release%20process')
    p.wait_for_selector('.t-editor .ProseMirror')
    p.locator('.t-editor li', has_text='Tag the release').first.click(click_count=3)
    p.get_by_role('toolbar', name='Format text').get_by_role('button', name='Comment').click()
    box = p.get_by_role('textbox', name='Comment', exact=True)
    box.wait_for()
    box.fill('@Sam can you check this step?')
    box.press('Control+Enter')
    CPATH = '.hatch/comments/Engineering/Release process.md.json'
    wait_note(CPATH, "t => !!t && t.includes('@Sam')")
    saved = note(CPATH) or ''
    check('a comment on picked text is saved beside the page, not in it', '@Sam can you check' in saved and 'Alex' in saved and '@Sam' not in (note('Engineering/Release process.md') or ''), saved)
    p.locator('.t-editor .h-comment-mark').first.wait_for()
    check('its text is highlighted in the page', p.locator('.t-editor .h-comment-mark').count() >= 1)
    page_box = p.get_by_role('textbox', name='Comment on this page')
    page_box.fill('Looks good overall')
    page_box.press('Control+Enter')
    wait_note(CPATH, "t => !!t && t.includes('Looks good overall')")
    check('a comment on the whole page is kept too', 'Looks good overall' in (note(CPATH) or ''))
    check('the page bar counts open comments', p.get_by_role('button', name='Comments, 2 open').count() == 1)
    shot(p, 'wiki-comments')
    th = p.get_by_role('complementary', name='Comments').locator('.h-comment-thread', has_text='Looks good overall')
    th.get_by_role('button', name='Resolve the comment on the page').click()
    wait_note(CPATH, "t => !!t && t.includes('\"resolved\": true')")
    check('Resolve marks the thread resolved for everyone', '"resolved": true' in (note(CPATH) or ''))
    # Sam, on another tab, sees the mention on Home and opens it
    s2 = ctx.new_page()
    s2.on('pageerror', lambda e: errors.append(str(e)))
    s2.goto(URL)
    s2.evaluate("Object.keys(localStorage).filter(k => k.startsWith('wiki:me:')).forEach(k => localStorage.removeItem(k))")
    s2.reload()
    s2.get_by_role('dialog', name='Who are you?').get_by_role('button', name='Sam').click()
    mention = s2.get_by_role('region', name='Mentions').get_by_role('link').first
    mention.wait_for()
    check('Home lists comments that mention you', 'can you check this step' in mention.inner_text(), mention.inner_text())
    mention.click()
    s2.wait_for_url('**/doc/engineering/release-process?thread=*')
    s2.locator('.h-comment-thread.is-active').wait_for()
    check('a mention opens the page with its thread beside it', '@Sam' in s2.locator('.h-comment-thread.is-active').inner_text())
    rb = s2.locator('.h-comment-thread.is-active').get_by_role('textbox')
    rb.fill('Done')
    rb.press('Control+Enter')
    wait_note(CPATH, "t => !!t && t.includes('Done')")
    check('a reply lands in the same thread, by who wrote it', '"author": "Sam"' in (note(CPATH) or ''))
    s2.close()
    # The inbox: Sam's mention and reply reach the people they're for, and commenting follows the page
    check('commenting follows the page', 'Engineering/Release process.md' in (note('.hatch/wiki/inbox/alex.json') or ''), note('.hatch/wiki/inbox/alex.json'))
    # Sam's tab picked Sam for this browser: Alex picks himself again
    p.evaluate("Object.keys(localStorage).filter(k => k.startsWith('wiki:me:')).forEach(k => localStorage.removeItem(k))")
    p.goto(URL + 'inbox')
    who2 = p.get_by_role('dialog', name='Who are you?')
    who2.wait_for(timeout=3000)
    who2.get_by_role('button', name='Alex').click()
    p.get_by_text('Sam replied on Release process').first.wait_for(timeout=8000)
    check("Alex's inbox has Sam's reply", 'Sam replied on Release process' in p.inner_text('main'), p.inner_text('main')[:300])
    p.get_by_role('button', name='Mark all read').click()
    wait_note('.hatch/wiki/inbox/alex.json', "t => !!t && t.includes('\"read\"')")
    check('Mark all read is kept in the inbox file', '"read"' in (note('.hatch/wiki/inbox/alex.json') or ''))

    # -- history: the page as it was, restored
    p.goto(URL + 'doc/handbook/welcome')
    p.wait_for_selector('.t-editor .ProseMirror')
    before = note('Handbook/Welcome.md') or ''
    p.wait_for_timeout(500)
    p.locator('.t-editor .ProseMirror').click()
    p.keyboard.press('Control+a')
    p.keyboard.type('Rewritten from scratch.')
    wait_note('Handbook/Welcome.md', "t => !!t && t.includes('Rewritten from scratch')")
    p.wait_for_timeout(2000)
    p.get_by_role('button', name='Page actions').click()
    p.get_by_role('menuitem', name='History').click()
    panel = p.get_by_role('complementary', name='History')
    panel.locator('.h-history-item').first.wait_for()
    check('History keeps the page as it was before the edit', panel.locator('.h-history-item').count() >= 1, panel.inner_text())
    panel.locator('.h-history-item').last.click()
    panel.locator('.h-diff, [aria-label="Changes since this version"]').first.wait_for()
    shot(p, 'wiki-history')
    panel.get_by_role('button', name='Restore this version').click()
    p.get_by_role('alertdialog', name='Restore this version?').get_by_role('button', name='Restore', exact=True).click()
    wait_note('Handbook/Welcome.md', "t => !!t && !t.includes('Rewritten from scratch')")
    after = note('Handbook/Welcome.md') or ''
    check('Restore puts the older version back', 'Rewritten from scratch' not in after and after.strip() == before.strip(), after[:200])
    p.locator('.t-editor .ProseMirror', has_text='Welcome to Northwind').wait_for(timeout=5000)
    check('the page shows it at once', 'Rewritten from scratch' not in p.locator('.t-editor').inner_text())

    # -- import from elsewhere, and download as a .zip
    import io, zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr('Team notes/Getting started.md', '# Getting started\n\nRead [[Tools]] first.\n')
        z.writestr('Team notes/Getting started/Tools.md', 'Editor, terminal, browser.\n')
    zpath = Path(tempfile.mkdtemp()) / 'Team notes.zip'
    zpath.write_bytes(buf.getvalue())
    p.goto(URL)
    side.get_by_role('button', name='New', exact=True).click()
    with p.expect_file_chooser() as fc:
        p.get_by_role('menuitem', name='Import pages').click()
    fc.value.set_files(str(zpath))
    p.wait_for_url('**/c/team-notes')
    check('an export from elsewhere becomes a new collection, with its nesting', note('Team notes/Getting started/Tools.md') is not None and side.get_by_role('link', name='Team notes').count() >= 1)
    check('its pages are listed in the collection', p.get_by_role('main').get_by_role('link', name='Getting started').count() == 1)
    p.get_by_role('button', name='Collection actions').click()
    with p.expect_download() as dl:
        p.get_by_role('menuitem', name='Download as .zip').click()
    names = zipfile.ZipFile(dl.value.path()).namelist()
    check('a collection downloads as a .zip of its pages, laid out as in the vault', 'Team notes/Getting started.md' in names and 'Team notes/Getting started/Tools.md' in names, names)

    # -- on the web: a page made public, and the public site downloaded
    p.goto(URL + 'doc/product/roadmap')
    p.wait_for_selector('.t-editor .ProseMirror')
    p.get_by_role('button', name='Share').click()
    p.get_by_role('menuitemcheckbox', name='Public on the web').or_(p.get_by_role('menuitem', name='Public on the web')).first.click()
    wait_note('Product/Roadmap.md', "t => !!t && t.includes('publish: true')")
    p.keyboard.press('Escape')
    check('Public on the web marks the page for every Hatch site, and says so', 'publish: true' in (note('Product/Roadmap.md') or '') and p.locator('.w-byline .w-badge', has_text='On the web').count() == 1)
    p.get_by_role('button', name='Public').click()
    with p.expect_download() as dl:
        p.get_by_role('menuitem', name='Download the public site (.zip)').click()
    names = zipfile.ZipFile(dl.value.path()).namelist()
    check('the public site has that page and nothing else from the wiki', any('roadmap' in n.lower() for n in names) and not any('laptop' in n.lower() or 'on-call' in n.lower() for n in names), names[:20])
    shot(p, 'wiki-share')

    # -- phone
    phone = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=3 if SHOTS else 1)
    q = phone.new_page()
    q.on('pageerror', lambda e: errors.append(str(e)))
    q.goto(URL + 'doc/Engineering/Laptop%20setup')
    q.get_by_role('dialog', name='Who are you?').get_by_role('button', name='Sam').click()
    q.wait_for_selector('.t-editor .ProseMirror')
    check('on a phone the page fits the screen', q.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    shot(q, 'wiki-phone')
    q.get_by_role('button', name='Open sidebar').click()
    q.get_by_role('navigation', name='Wiki').get_by_role('link', name='Handbook').wait_for()
    check('the phone sidebar opens over the page', q.get_by_role('navigation', name='Wiki').is_visible())
    shot(q, 'wiki-phone-sidebar')

    check('no page errors', not errors, '; '.join(errors[:3]))
    b.close()

server.shutdown()
print('\nall passed' if not failures else f'\n{len(failures)} failed')
sys.exit(1 if failures else 0)
