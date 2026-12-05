"""Team (apps/team), the tasks, docs and chat app built on Hatch's packages: a
task made, moved on the board, renamed (links follow, old addresses still
open it), a page written in the editor, a chat message with a [[link]] and a
thread reply, search across all three, every change landing as a note in
the vault, and typing, posts and moves reaching a second tab as they happen.

Builds Team on its own and serves it, so the Hatch web build the other suites
get is not used.

Usage: python3 scripts/e2e-team.py [<url, ignored>] [<screenshot dir>]
"""
import functools
import re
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

out = Path(tempfile.mkdtemp(prefix='hatch-team-'))
subprocess.run(['npx', 'vite', 'build', '--outDir', str(out), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/team', check=True)
with socket.socket() as s:
    s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
class AppHandler(http.server.SimpleHTTPRequestHandler):
    """Files as they are; any other address gets the app's page, as a real host serves it (/projects/Website...)"""
    def send_head(self):
        if not Path(self.translate_path(self.path)).exists():
            self.path = '/index.html'
        return super().send_head()
handler = functools.partial(AppHandler, directory=str(out))
handler.log_message = lambda *a: None
server = http.server.ThreadingHTTPServer(('127.0.0.1', port), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{port}/'

# Reads a note from the vault the app keeps in the browser (OPFS), the way an agent would read the folder
READ = """async (path) => {
  let dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')).getDirectoryHandle('default')
  const parts = path.split('/')
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p)
  try { return await (await (await dir.getFileHandle(parts.at(-1))).getFile()).text() } catch { return null }
}"""

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.t-sidebar')
    note = lambda path: p.evaluate(READ, path)

    who = p.get_by_role('dialog', name='Who are you?')
    who.wait_for()
    check('the first visit asks who you are, nobody is picked for you', who.is_visible() and not p.evaluate("Object.keys(localStorage).some((k) => k.startsWith('team:me:'))"))
    check('you can add your own name there, and agents are not offered as you', who.get_by_role('textbox', name='Your name').count() == 1 and who.get_by_role('button', name='Agent').count() == 0)
    who.get_by_role('button', name='Alex').click()
    who.wait_for(state='hidden')

    side = p.get_by_role('navigation', name='Workspace')
    check('opens on the starter workspace: projects, pages and channels', side.get_by_role('link', name='Website').count() == 1 and side.get_by_role('link', name='Launch plan').count() == 1 and side.get_by_role('link', name='general').count() == 1)
    check('home lists open tasks assigned to you', p.get_by_role('link', name='Write the launch post').count() >= 1)

    # -- tasks: a board, a new task, a move, a rename
    side.get_by_role('link', name='Website').click()
    p.wait_for_selector('.t-board')
    check('the board has a column per status, with counts', p.locator('.t-column-head h2').all_inner_texts()[:5] == ['Backlog', 'Todo', 'In progress', 'In review', 'Done'])
    p.get_by_role('button', name='New task').click()
    p.get_by_role('textbox', name='Title').last.fill('Status page')
    p.get_by_role('button', name='Create').click()
    p.wait_for_selector('textarea.t-title')
    check('a new task opens with the next id', p.locator('.t-crumbs').inner_text().endswith('WEB-6'), p.locator('.t-crumbs').inner_text())
    text = note('Projects/Website/Status page.md') or ''
    check('it is a note with its properties', 'id: WEB-6' in text and 'status: Backlog' in text, text)

    p.get_by_role('button', name='Status: Backlog. Change').click()
    p.get_by_role('menuitem', name='In progress').click()
    p.wait_for_timeout(200)
    check('changing the status writes it to the note', 'status: In progress' in (note('Projects/Website/Status page.md') or ''))
    p.get_by_role('button', name='Due: Empty. Change').click()
    picker = p.get_by_role('dialog', name='Due date')
    check('the due date opens Hatch\'s date picker on today', picker.locator('[aria-current=date]').evaluate('(el) => el === document.activeElement'))
    p.keyboard.press('ArrowRight'); p.keyboard.press('Enter')
    p.wait_for_timeout(200)
    check('picking a day writes it as a date', re.search(r'due: \d{4}-\d{2}-\d{2}', note('Projects/Website/Status page.md') or '') is not None, note('Projects/Website/Status page.md'))
    p.get_by_role('button', name='Add a label').click()
    p.keyboard.type('infra'); p.keyboard.press('Enter'); p.keyboard.press('Escape')
    p.wait_for_timeout(200)
    check('a label goes in as a chip and into the note', p.locator('.t-props .h-chip', has_text='infra').count() == 1 and 'infra' in (note('Projects/Website/Status page.md') or ''))

    p.locator('.ProseMirror').click()
    p.keyboard.type('Uptime for the API and the site. See [[Launch pl')
    p.wait_for_timeout(200)
    p.keyboard.press('Enter')
    p.wait_for_timeout(700)
    check('the description saves under the properties', 'Uptime for the API' in (note('Projects/Website/Status page.md') or '').split('---')[-1])

    # Rename straight after typing, before the save would have run on its own
    p.locator('.ProseMirror').press('End')
    p.keyboard.type(' Typed right before the rename.')
    title = p.locator('textarea.t-title')
    title.fill('Status and uptime page'); title.press('Enter')
    p.wait_for_function("location.pathname === '/projects/website/status-and-uptime-page'")
    p.wait_for_timeout(300)
    check('renaming moves the note', note('Projects/Website/Status and uptime page.md') is not None and note('Projects/Website/Status page.md') is None)
    check('what was typed just before the rename is kept', 'Typed right before the rename.' in (note('Projects/Website/Status and uptime page.md') or ''), note('Projects/Website/Status and uptime page.md'))
    p.goto(URL + 'projects/Website/Status%20page')
    p.wait_for_function("location.pathname === '/projects/website/status-and-uptime-page'")
    check('the old address still opens it (the move log)', p.locator('textarea.t-title').input_value() == 'Status and uptime page')
    title = p.locator('textarea.t-title')
    title.fill('Not this name'); title.press('Escape')
    p.wait_for_timeout(300)
    check('Escape in the title leaves the name as it was', title.input_value() == 'Status and uptime page' and note('Projects/Website/Not this name.md') is None and 'status-and-uptime-page' in p.evaluate('location.pathname'))
    title.fill('Picked with an input method')
    title.evaluate("(el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))")
    p.wait_for_timeout(300)
    check('Enter that picks an input-method candidate doesn\'t rename', note('Projects/Website/Picked with an input method.md') is None and title.evaluate('(el) => el === document.activeElement'))
    title.press('Escape')

    # From one task straight to another (a sub-task link): the editor shows and saves the new note, not the old one
    p.goto(URL + 'projects/Website/Pricing%20page'); p.wait_for_selector('.t-editor .ProseMirror')
    # Addresses read like the workspace, links move without reloading, Back works, and old #/ addresses still land
    p.evaluate('window.__stay = 1')
    p.locator('.t-sidebar').get_by_role('link', name='general').click()
    p.wait_for_function("location.pathname === '/chat/general'")
    check('a link moves inside the app without reloading the page', p.evaluate('window.__stay') == 1)
    p.go_back(); p.wait_for_function("location.pathname === '/projects/website/pricing-page'")
    check('Back returns to the task', p.locator('textarea.t-title').input_value() == 'Pricing page')
    p.goto(URL + '#/task/Projects%2FWebsite%2FPricing%20page.md'); p.wait_for_selector('textarea.t-title')
    check('an old #/ address opens at its new one', p.evaluate('location.pathname + location.hash') == '/projects/website/pricing-page', p.evaluate('location.href'))
    p.locator('.t-related', has_text='Sub-tasks').get_by_role('link').first.click()
    p.wait_for_function("document.querySelector('textarea.t-title')?.value === 'Write the launch post'")
    p.wait_for_selector('.t-editor .ProseMirror')
    check('another task opens with its own text', 'Draft is in' in p.locator('.t-editor').inner_text() and 'Three plans' not in p.locator('.t-editor').inner_text())
    p.locator('.ProseMirror').click(); p.keyboard.press('Control+End'); p.keyboard.type(' Second note edit.')
    p.wait_for_timeout(700)
    check('typing there saves to that task', 'Second note edit.' in (note('Projects/Website/Write the launch post.md') or '') and 'Second note edit.' not in (note('Projects/Website/Pricing page.md') or ''))

    p.goto(URL + 'projects/Website')
    p.wait_for_selector('.t-board')
    card = p.locator('.t-card', has_text='Blog index')
    card.drag_to(p.locator('[data-status="Todo"]'))
    p.wait_for_timeout(300)
    check('dragging a card to a column sets its status', 'status: Todo' in (note('Projects/Website/Blog index.md') or ''))
    p.get_by_role('radio', name='List').click()
    check('the list view groups tasks by status', p.locator('.t-list-head').count() >= 3)

    # -- docs: rename a page, links in tasks follow
    side.get_by_role('link', name='Launch plan').click()
    p.wait_for_selector('.t-editor .ProseMirror')
    check('a page opens in the Hatch editor', 'We launch on' in p.locator('.t-editor').inner_text())
    title = p.locator('textarea.t-title')
    title.fill('Launch'); title.press('Enter')
    p.wait_for_function("location.pathname === '/docs/launch'")
    p.wait_for_timeout(300)
    check('renaming a page fixes links to it in tasks', '[[Launch]]' in (note('Projects/Website/Status and uptime page.md') or ''), note('Projects/Website/Status and uptime page.md'))
    check('and in project notes', '[[Launch]]' in (note('Projects/Website/Website.md') or ''))
    check('its sub-pages moved with it', note('Docs/Launch/Pricing notes.md') is not None)

    # -- chat
    side.get_by_role('link', name='general').click()
    box = p.get_by_role('textbox', name='Message #general')
    check('the message box is Hatch\'s editor', box.evaluate("(el) => el.classList.contains('ProseMirror') && el.closest('.t-composer-box') !== null"))
    check('the empty box has no scrollbar', box.evaluate("(el) => { const b = el.closest('.t-composer-box'); return b.scrollHeight <= b.clientHeight }"))
    box.click()
    p.keyboard.type('/')
    p.wait_for_selector('.h-slash [role=option]')
    check('/ opens the block menu, with links and mentions first', p.get_by_role('option', name=re.compile('Link a page or task')).count() == 1 and p.get_by_role('option', name=re.compile('Mention someone')).count() == 1)
    menu = p.locator('.h-slash:not([hidden])').bounding_box()
    check('the menu opens above the box, at full height, not squeezed into it', menu is not None and menu['height'] > 200 and menu['y'] >= 0 and menu['y'] + menu['height'] <= p.locator('.t-composer-box .ProseMirror').bounding_box()['y'] + 8, menu)
    p.keyboard.press('Escape'); p.keyboard.press('Backspace')
    p.keyboard.type('Pricing is final, see [[Pricing pa')
    p.wait_for_selector('[role=option]:has-text("Pricing page")')
    p.keyboard.press('Enter')
    p.keyboard.type(' @Pri')
    p.wait_for_selector('[role=option]:has-text("Priya")')
    p.keyboard.press('Enter')
    p.wait_for_timeout(100)
    p.keyboard.press('Enter')
    p.wait_for_function("[...document.querySelectorAll('.t-message')].some((m) => m.textContent.includes('Pricing is final'))")
    msg = p.locator('.t-chat-main .t-message', has_text='Pricing is final')
    check('a message shows with its link and mention', msg.get_by_role('link', name='Pricing page').count() == 1 and msg.locator('.t-mention').count() == 1)
    days = [l for l in p.evaluate("""async () => { const d = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')).getDirectoryHandle('default')).getDirectoryHandle('Chat'); const g = await d.getDirectoryHandle('general'); const out = []; for await (const k of g.keys()) out.push(k); return out }""") if l.endswith('.md')]
    today = max(days)
    text = note(f'Chat/general/{today}') or ''
    check("it's appended to today's note in the chat format", '· ' in text and 'Pricing is final, see [[Pricing page]] @Priya' in text, text[-300:])
    msg.hover(); msg.get_by_role('button', name='Reply in thread').click()
    reply = p.get_by_role('textbox', name='Reply')
    reply.click(); p.keyboard.type('Great, shipping it'); p.keyboard.press('Enter')
    # The box is an editor now, so its text is on the page too: wait for the message itself
    p.wait_for_function("[...document.querySelectorAll('.t-thread .t-message')].some((m) => m.textContent.includes('Great, shipping it'))")
    check('a reply goes in the thread', p.locator('.t-thread .t-message').get_by_text('Great, shipping it').count() == 1)
    msg.get_by_role('button', name='1 reply').wait_for(timeout=3000)
    check('with a thread open, its channel stays current in the sidebar', p.locator('.t-sidebar a[aria-current=page]').inner_text().strip() == 'general' and '/chat/general/' in p.evaluate('location.pathname'))
    check('the message counts its replies', msg.get_by_role('button', name='1 reply').count() == 1)
    msg.get_by_role('link', name='Pricing page').click()
    p.wait_for_selector('textarea.t-title')
    check('a link in chat opens the task', p.locator('textarea.t-title').input_value() == 'Pricing page')
    check('the task lists where it was mentioned, chat included', p.locator('.t-related', has_text='Mentioned in').get_by_text('#general').count() >= 1)

    # -- search
    p.keyboard.press('Control+k')
    p.get_by_role('combobox', name='Search tasks, docs and chat').fill('uptime')
    p.wait_for_selector('[role=option]')
    check('search finds tasks', p.get_by_role('option').first.inner_text().startswith('WEB-6'), p.get_by_role('option').first.inner_text())
    p.get_by_role('combobox', name='Search tasks, docs and chat').fill('WEB-2')
    p.wait_for_selector('[role=option]')
    check('search finds a task by its id', p.get_by_role('option').first.inner_text().startswith('WEB-2'), p.get_by_role('option').first.inner_text())
    p.get_by_role('combobox', name='Search tasks, docs and chat').fill('shipping')
    p.wait_for_selector('[role=option]')
    check('search finds chat', 'Thread' in p.get_by_role('option').first.inner_text() or '#general' in p.get_by_role('option').first.inner_text())
    p.keyboard.press('Escape')

    # -- two tabs: typing, posts and board moves reach the other tab at once (@hatch/react's live hints), with no disk poll
    p2 = ctx.new_page()
    p2.on('pageerror', lambda e: errors.append(str(e)))
    p2.goto(URL + '#/chat/general'); p2.wait_for_selector('.t-chat-main .t-message')
    p.goto(URL + '#/chat/general'); p.wait_for_selector('.t-chat-main .t-message')
    box = p.get_by_role('textbox', name='Message #general')
    box.click(); box.press_sequentially('Deploy is green')
    try:
        p2.wait_for_function("document.querySelector('.t-chat-main .t-typing')?.textContent.includes('Alex is typing')", timeout=3000); typing = True
    except Exception:
        typing = False
    check('typing in one tab shows as typing in the other', typing, p2.locator('.t-chat-main .t-typing').inner_text())
    composer_y = p2.get_by_role('textbox', name='Message #general').bounding_box()['y']
    box.press('Enter')
    try:
        p2.wait_for_function("[...document.querySelectorAll('.t-chat-main .t-message')].some((m) => m.textContent.includes('Deploy is green'))", timeout=3000); landed = True
    except Exception:
        landed = False
    check('a post shows in the other tab at once', landed)
    p2.wait_for_function("!document.querySelector('.t-chat-main .t-typing').textContent.trim()", timeout=3000)
    check('and the typing line clears without moving the composer', p2.get_by_role('textbox', name='Message #general').bounding_box()['y'] == composer_y)
    p2.goto(URL + '#/project/Projects%2FWebsite'); p2.wait_for_selector('.t-board')
    # Moved from the task's own page: any write in one tab reaches the other, not only the board's
    p.goto(URL + '#/task/Projects%2FWebsite%2FBlog%20index.md'); p.wait_for_selector('textarea.t-title')
    p.get_by_role('button', name='Status: Todo. Change').click()
    p.get_by_role('menuitem', name='In review').click()
    try:
        p2.locator('[data-status="In review"] .t-card', has_text='Blog index').wait_for(timeout=3000); moved = True
    except Exception:
        moved = False
    check('a task moved in one tab moves on the board in the other', moved, [note('Projects/Website/Blog index.md'), p2.locator('.t-card', has_text='Blog index').evaluate("(el) => el.closest('[data-status]').dataset.status")])
    p2.close()

    # -- big lists: a long column and a busy day draw a page at a time, and a reload starts from the saved index
    p.evaluate("""async () => {
      const root = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')).getDirectoryHandle('default')
      const put = async (path, text) => { let dir = root; const parts = path.split('/'); for (const x of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(x, { create: true }); const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(text); await w.close() }
      const jobs = []
      for (let i = 1; i <= 150; i++) jobs.push(put(`Projects/Website/Bulk task ${i}.md`, `---\nid: WEB-${100 + i}\nstatus: Backlog\n---\n\nBulk ${i}.\n`))
      let chat = ''
      for (let i = 0; i < 250; i++) chat += `###### Sam · 10:${String(i % 60).padStart(2, '0')} ^m-bulk${String(i).padStart(3, '0')}\n\nBusy message ${i}\n\n`
      jobs.push(put('Chat/busy/2026-01-05.md', chat))
      await Promise.all(jobs)
    }""")
    # Files written straight to the browser's storage raise no change, so the first reload reads them from disk
    # (on top of the earlier index) and saves a new index a few seconds later, in idle time
    p.goto('about:blank'); p.goto(URL + 'projects/Website')
    p.wait_for_function("Number(document.querySelector('.t-column[data-status=\"Backlog\"] .h-badge')?.textContent) >= 150", timeout=10000)
    # The index is saved 3 s after the last change, in idle time (up to 5 s more): check until it holds the new files
    saved = False
    for _ in range(30):
        p.wait_for_timeout(500)
        saved = p.evaluate("""() => new Promise((done) => {
      const r = indexedDB.open('hatch-snapshots', 1)
          r.onsuccess = () => { const g = r.result.transaction('v').objectStore('v').get('team:browser:default'); g.onsuccess = () => done(JSON.stringify(g.result ?? null).includes('Bulk task 150')); g.onerror = () => done(false) }
          r.onerror = () => done(false)
        })""")
        if saved:
            break
    check('the saved index holds the new files before the reload', saved is True, saved)
    p.goto('about:blank'); p.goto(URL + 'projects/Website')
    backlog = p.locator('.t-column[data-status="Backlog"]')
    p.wait_for_function("Number(document.querySelector('.t-column[data-status=\"Backlog\"] .h-badge')?.textContent) >= 150", timeout=10000)
    check('a reload starts from the saved index and picks up files written since', backlog.locator('.t-column-head').inner_text().split()[-1].isdigit() and int(backlog.locator('.t-column-head').inner_text().split()[-1]) >= 150, backlog.locator('.t-column-head').inner_text())
    drawn = backlog.locator('.t-card').count()
    check('a long column draws a page of cards, not all of them', 0 < drawn < 150, drawn)
    check('each card says where it is in the whole column', backlog.locator('li').first.get_attribute('aria-setsize') == backlog.locator('.t-column-head .h-badge').inner_text())
    for _ in range(12):
        p.evaluate("document.querySelector('#t-main').scrollTop = 1e9"); p.wait_for_timeout(150)
    check('scrolling down draws the rest', backlog.locator('.t-card').count() == int(backlog.locator('.t-column-head .h-badge').inner_text()), backlog.locator('.t-card').count())
    side.get_by_role('link', name='busy').click()
    p.wait_for_selector('.t-chat-main .t-message')
    msgs = p.locator('.t-chat-main .t-message')
    check('a busy day draws its newest messages first', msgs.count() == 100 and 'Busy message 249' in msgs.last.inner_text(), msgs.count())
    top = msgs.first
    first_text = top.inner_text()
    p.evaluate("document.querySelector('.t-chat-main .t-messages').scrollTop = 0")
    p.wait_for_function("document.querySelectorAll('.t-chat-main .t-message').length > 100")
    p.wait_for_timeout(100)
    still = p.locator('.t-chat-main .t-message', has_text=first_text.split('\n')[-1]).first.bounding_box()
    box = p.locator('.t-chat-main .t-messages').bounding_box()
    check('scrolling up draws older ones, and what you were reading stays in view', still is not None and box['y'] <= still['y'] <= box['y'] + box['height'], [still, box])

    if SHOTS:
        for scheme in ('light', 'dark'):
            p.emulate_media(color_scheme=scheme)
            p.goto(URL + 'projects/Website'); p.wait_for_selector('.t-board'); p.wait_for_timeout(300)
            p.screenshot(path=str(SHOTS / f'team-board-{scheme}.png'))
    # On a phone, controls are touch sized (44px targets) and fields don't make iOS zoom (16px)
    phone = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    q = phone.new_page()
    q.goto(URL + 'projects/Website/Pricing%20page'); q.wait_for_selector('textarea.t-title')
    q.get_by_role('dialog', name='Who are you?').get_by_role('button', name='Sam').click()
    row = q.locator('.t-related .t-row').first.bounding_box()['height']
    check('rows are 44px touch targets on a phone', row >= 44, row)
    h = q.get_by_role('button', name='Status: In progress. Change').bounding_box()['height']
    q.get_by_role('button', name='Add a label').click()
    size = q.evaluate("parseFloat(getComputedStyle(document.querySelector('.h-prop-add-item')).fontSize)")
    title = q.evaluate("parseFloat(getComputedStyle(document.querySelector('.t-title')).fontSize)")
    check('touch-sized fields on a phone, 16px so iOS doesn\'t zoom, and the title keeps its size', h >= 44 and size >= 16 and title > 24, [h, size, title])
    q.keyboard.press('Escape')
    q.locator('.t-props').get_by_role('button', name=re.compile('^Due: ')).click()
    day = q.locator('.h-datepicker-day').first.bounding_box()
    box = q.locator('.h-datepicker').bounding_box()
    check('date picker days are 44px touch targets on a phone, and the month fits the screen', day['height'] >= 44 and day['width'] >= 40 and box['x'] >= 0 and box['x'] + box['width'] <= 390, [day, box])
    q.keyboard.press('Escape')
    q.get_by_role('button', name='Open sidebar').click()
    q.get_by_role('button', name='Close sidebar').wait_for()
    check('with the sidebar open, the page behind is out of reach', q.evaluate("document.querySelector('#t-main').inert") is True)
    q.keyboard.press('Escape')
    q.wait_for_function("!document.querySelector('#t-main').inert")
    q.get_by_role('button', name='Close sidebar').wait_for(state='hidden')
    check('Escape closes the phone sidebar', not q.get_by_role('button', name='Close sidebar').is_visible())
    phone.close()

    check('no page errors', not errors, errors)
    b.close()
server.shutdown()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
