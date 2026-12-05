"""Hatch's shadcn registry (apps/registry) in a shadcn app (apps/shadcn-demo):
the board, chat, search, editor and grid on one vault, in Tailwind and
shadcn's theme. A task added and moved, a message posted with typing shown in
a second tab, search, the editor saving to its note, the grid's rows and
menu, and Hatch's styles leaving the host page alone, light and dark.

Builds the demo on its own and serves it.

Usage: python3 scripts/e2e-shadcn.py [<url, ignored>] [<screenshot dir>]
"""
import functools
import json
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

out = Path(tempfile.mkdtemp(prefix='hatch-shadcn-'))
subprocess.run(['npx', 'tsx', 'scripts/build-editor-package.ts'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
subprocess.run(['npx', 'vite', 'build', '--outDir', str(out), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/shadcn-demo', check=True)
with socket.socket() as s:
    s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
handler = functools.partial(Quiet, directory=str(out))
server = http.server.ThreadingHTTPServer(('127.0.0.1', port), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{port}/'

READ = """async (path) => {
  let dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('vaults')).getDirectoryHandle('app')
  const parts = path.split('/')
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p)
  try { return await (await (await dir.getFileHandle(parts.at(-1))).getFile()).text() } catch { return null }
}"""

with sync_playwright() as pw:
    # WebMCP on, as chrome://flags/#enable-webmcp-testing does: the components give the browser's AI their tools
    b = launch(pw, args=['--no-sandbox', '--enable-features=WebMCP'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('[aria-label="Website board"]')
    note = lambda path: p.evaluate(READ, path)

    board = p.locator('[aria-label="Website board"]')
    check('the board has a column per status', board.locator('section h3').all_inner_texts()[:5] == ['Backlog', 'Todo', 'In progress', 'In review', 'Done'])
    add = board.locator('section[data-status="Todo"]').get_by_role('textbox', name='Add a task')
    add.fill('Ship the registry'); add.press('Enter')
    board.locator('section[data-status="Todo"]', has_text='Ship the registry').wait_for()
    text = note('Projects/Website/Ship the registry.md') or ''
    check('a task added on the board is a note, assigned to you', 'status: Todo' in text and 'assignee: Alex' in text, text)
    board.get_by_text('Ship the registry').drag_to(board.locator('section[data-status="In progress"]'))
    p.wait_for_timeout(300)
    check('dragging a card to a column sets its status', 'status: In progress' in (note('Projects/Website/Ship the registry.md') or ''))
    card = board.get_by_role('button', name='Ship the registry, in In progress')
    card.focus(); p.keyboard.press('ArrowRight')
    board.locator('section[data-status="In review"]', has_text='Ship the registry').wait_for(timeout=3000)
    p.wait_for_timeout(200)
    check('the right arrow key moves a focused card a column on, and focus stays on it',
          'status: In review' in (note('Projects/Website/Ship the registry.md') or '') and p.evaluate("document.activeElement?.innerText?.includes('Ship the registry')"))

    q = ctx.new_page(); q.on('pageerror', lambda e: errors.append(str(e)))
    q.goto(URL + '?as=Sam'); q.wait_for_selector('[aria-label="Website board"]')
    p.bring_to_front()
    box = p.get_by_role('textbox', name='Message #general')
    box.click(); box.press_sequentially('Registry is live')
    try:
        q.locator('section[aria-label="#general"] [aria-live]').filter(has_text='Alex is typing').wait_for(timeout=3000); typing = True
    except Exception:
        typing = False
    check('typing shows in the other tab', typing)
    box.press('Enter')
    try:
        q.locator('section[aria-label="#general"] li', has_text='Registry is live').wait_for(timeout=3000); landed = True
    except Exception:
        landed = False
    check('a message posts, and shows in the other tab at once', landed)
    check('the moved card shows there too', q.locator('[aria-label="Website board"] section[data-status="In review"]', has_text='Ship the registry').count() == 1)
    q.close()

    search = p.get_by_role('combobox', name='Search')
    search.fill('web-2')
    p.get_by_role('option').first.wait_for()
    check('search finds a task by its id', 'Footer links' in p.get_by_role('option').first.inner_text(), p.get_by_role('option').first.inner_text())
    search.press('Escape')
    check('Escape closes the results', p.get_by_role('option').count() == 0)
    search.press('ArrowDown')
    search.press('Enter')
    check('picking a result hands its path to the app', p.get_by_text('Opened Projects/Website/Footer links are broken on mobile.md').count() == 1)

    p.locator('.ProseMirror p').first.click(); p.keyboard.press('End'); p.keyboard.press('Enter'); p.keyboard.type('Written in a shadcn app.')
    p.wait_for_timeout(900)
    check('the editor writes Markdown back to its note', 'Written in a shadcn app.' in (note('Docs/Launch plan.md') or ''))
    p.keyboard.press('Enter'); p.keyboard.type('/')
    p.locator('.h-slash-title').first.wait_for(timeout=3000)
    check('the editor\'s / menu opens', p.locator('.h-slash-title').first.is_visible())
    p.keyboard.press('Escape')

    # The browser's AI calls the components' own tools (WebMCP) instead of clicking
    def tool(name, args=None):
        return p.evaluate("""async ([name, args]) => {
          const t = (await document.modelContext.getTools()).find((t) => t.name === name)
          return t ? await document.modelContext.executeTool(t, args) : 'no tool ' + name
        }""", [name, args or {}])
    names = p.evaluate("(async () => (await document.modelContext.getTools()).map((t) => t.name).sort())()")
    check('each component gives the browser its tools', all(n in names for n in ['board_read', 'board_add_card', 'board_move_card', 'chat_read', 'chat_post', 'search_vault', 'open_result', 'editor_read', 'editor_edit']), names)
    cols = json.loads(tool('board_read'))
    check('board_read gives the columns and cards', [c['status'] for c in cols][:2] == ['Backlog', 'Todo'] and any(x['title'] == 'Ship the registry' for c in cols for x in c['cards']))
    added = json.loads(tool('board_add_card', {'title': 'Agent card', 'status': 'Todo'}))
    board.locator('section[data-status="Todo"]', has_text='Agent card').wait_for(timeout=3000)
    check('board_add_card adds a card that shows on the board', 'status: Todo' in (note(added['path']) or ''), added)
    moved = tool('board_move_card', {'card': 'Agent card', 'status': 'Done'})
    board.locator('section[data-status="Done"]', has_text='Agent card').wait_for(timeout=3000)
    check('board_move_card moves it by title', 'status: Done' in (note(added['path']) or ''), moved)
    check('a card that is not there says how to find one', tool('board_move_card', {'card': 'Nope', 'status': 'Done'}).startswith('Error: No card "Nope"'))
    tool('chat_post', {'text': 'Posted by the browser agent'})
    p.locator('section[aria-label="#general"] li', has_text='Posted by the browser agent').wait_for(timeout=3000)
    check('chat_post posts and chat_read reads it back', 'Posted by the browser agent' in tool('chat_read', {'last': 3}))
    check('search_vault finds a task by its id', 'Footer links' in tool('search_vault', {'query': 'web-2'}))
    check('editor_read gives the editor\'s Markdown', 'Written in a shadcn app.' in tool('editor_read'))
    tool('editor_edit', {'append': 'Added by the browser agent.'})
    p.locator('.ProseMirror', has_text='Added by the browser agent.').wait_for(timeout=3000)
    p.wait_for_timeout(900)
    check('editor_edit changes the editor and its note', 'Added by the browser agent.' in (note('Docs/Launch plan.md') or ''))

    grid = p.locator('.h-csv')
    p.wait_for_function("Number(document.querySelector('.h-csv').getAttribute('aria-rowcount')) > 100000", timeout=10000)
    check('the grid draws a screenful of a 100,000-row file', 0 < grid.locator('.h-csv-row').count() < 200, grid.locator('.h-csv-row').count())
    pad = p.evaluate("parseFloat(getComputedStyle(document.querySelector('.h-csv-head .h-base-th')).paddingLeft)")
    check('the host page\'s reset leaves the grid\'s column heads alone', pad >= 8, pad)
    grid.locator('.h-csv-row').nth(1).locator('.h-csv-cell').nth(2).click(button='right')
    check('right-click opens the grid\'s menu', p.get_by_role('menuitem', name='Sort ascending').is_visible())
    p.keyboard.press('Escape')

    for scheme in ('light', 'dark'):
        p.emulate_media(color_scheme=scheme); p.wait_for_timeout(200)
        # Lightness of a computed color (Chrome reports these as lab(L a b)), 0 to 100
        light = lambda js: p.evaluate(f"(() => {{ const c = document.createElement('canvas').getContext('2d'); c.fillStyle = {js}; c.fillRect(0, 0, 1, 1); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 2.55 }})()")
        bg = light("getComputedStyle(document.body).backgroundColor")
        cell = light("getComputedStyle(document.querySelector('.h-csv-row .h-csv-cell:nth-child(3)')).color")
        ok = bg > 90 and cell < 30 if scheme == 'light' else bg < 10 and cell > 70
        check(f'{scheme}: the page keeps shadcn\'s background and the grid\'s text follows it', ok, [bg, cell])
        # Menus open outside the components (on <body>), so Hatch's colors on the page itself follow .dark too
        root = light("getComputedStyle(document.documentElement).getPropertyValue('--h-bg')")
        check(f'{scheme}: Hatch\'s colors for menus outside the components follow the page', root > 90 if scheme == 'light' else root < 20, root)
        if SHOTS:
            p.screenshot(path=str(SHOTS / f'shadcn-{scheme}.png'), full_page=True)

    kbd = p.evaluate("(() => { const k = document.createElement('kbd'); k.textContent = 'K'; document.body.append(k); const s = getComputedStyle(k); const out = [s.paddingLeft, s.borderTopWidth]; k.remove(); return out })()")
    check('Hatch\'s keycap style stays off the host page\'s own <kbd>', kbd == ['0px', '0px'], kbd)

    short = b.new_context(viewport={'width': 1280, 'height': 400})
    sp = short.new_page(); sp.goto(URL); sp.wait_for_selector('section[aria-label="#general"] li'); sp.wait_for_timeout(300)
    check('the chat keeps to its own list: the page isn\'t scrolled on load', sp.evaluate('scrollY') == 0, sp.evaluate('scrollY'))
    short.close()

    phone = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
    m = phone.new_page(); m.goto(URL); m.wait_for_selector('[aria-label="Website board"]')
    check('no sideways scroll on a phone', m.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), m.evaluate('document.documentElement.scrollWidth'))
    phone.close()

    check('no page errors', not errors, errors)
    b.close()
server.shutdown()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
