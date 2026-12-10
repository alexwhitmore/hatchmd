"""Apps built as plugins: the chat and tasks examples, sandboxed, end to end.

Covers a plugin's own view (its address, Back), live channels between two
windows, safe appends and property changes from a sandbox frame, and agent
tools answered by the frame.

Usage: python3 scripts/e2e-plugin-apps.py <url> [screenshot dir]
"""
import json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
ROOT = Path(__file__).resolve().parent.parent / 'examples' / 'plugins'
PLUGINS = {pid: {f: (ROOT / pid / f).read_text() for f in ('manifest.json', 'main.js')} for pid in ('chat', 'tasks')}
failures = []

INSTALL = '''async ({ plugins, files }) => {
  const fs = __hatch.state.vault.fs
  for (const [path, text] of Object.entries(files)) await fs.writeText(path, text)
  for (const [id, f] of Object.entries(plugins)) for (const [name, text] of Object.entries(f)) await fs.writeText(`.hatch/plugins/${id}/${name}`, text)
  await __hatch.loadVault(fs, __hatch.state.vaultName, __hatch.state.vaultLocation)
  for (const id of Object.keys(plugins)) await __hatch.plugins.setEnabled(id, true)
}'''
FILES = {
    'Tasks/Tasks.md': '---\nkey: CAB\nstatuses: [todo, doing, done]\n---\n',
    'Tasks/CAB-1 Order lumber.md': '---\nid: CAB-1\nstatus: todo\nassignee: Alex\n---\nTwo by sixes.\n',
    'Tasks/CAB-2 Fix the porch.md': '---\nid: CAB-2\nstatus: doing\n---\n',
}

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

def read(p, path):
    return p.evaluate('(path) => __hatch.state.vault.fs.readText(path).catch(() => null)', path)

def wait_for(fn, ms=5000):
    import time
    end = time.time() + ms / 1000
    while time.time() < end:
        try:
            if fn(): return True
        except Exception:
            pass
        time.sleep(0.1)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 860})
    errors = []
    a = ctx.new_page(); a.on('pageerror', lambda e: errors.append(str(e)))
    a.goto(URL); a.wait_for_selector('.h-editor h1')
    a.evaluate(INSTALL, {'plugins': PLUGINS, 'files': FILES})
    check('both plugins start in their sandboxes', a.evaluate("['chat', 'tasks'].every((id) => __hatch.plugins.isEnabled(id))"), a.evaluate("JSON.stringify(__hatch.plugins.list().map(p => [p.manifest.id, p.enabled, p.error]))"))

    # Chat: a view of its own, with an address
    a.evaluate("__hatch.plugins.run('chat:open')")
    a.wait_for_selector('.h-plugin-view iframe.h-plugin-frame.is-view')
    check('the chat opens as a view with its own address', a.evaluate('location.pathname') == '/view/chat/channel/general', a.evaluate('location.pathname'))
    check('the window title names it', a.title().startswith('Chat · general'), a.title())
    chat = a.frame_locator('.h-plugin-view iframe')
    chat.locator('#chat-text').fill('Hello from the sandbox')
    chat.locator('#chat-text').press('Enter')
    day = None
    def posted():
        global day
        day = a.evaluate("__hatch.state.vault.allNotes().map(n => n.path).find(p => p.startsWith('Chat/general/'))")
        return bool(day) and 'Hello from the sandbox' in (read(a, day) or '')
    check('sending appends the message to today’s note', wait_for(posted), day)
    check('in the documented format', bool(day) and (read(a, day) or '').lstrip().startswith('###### Me · '), read(a, day) if day else '')
    check('and it shows in the list', wait_for(lambda: 'Hello from the sandbox' in chat.locator('.chat-messages').inner_text()))
    frame_h = a.evaluate("document.querySelector('.h-plugin-view iframe').getBoundingClientRect().height")
    main_h = a.evaluate("document.querySelector('.h-plugin-view').getBoundingClientRect().height")
    check('the view fills the main area', frame_h >= main_h - 2 and frame_h > 400, (frame_h, main_h))

    # Agent tools: the chat's model calls a tool, the frame answers
    tools = a.evaluate("__hatch.plugins.agentTools.all().map(t => t.id).sort()")
    check('agent tools from both plugins', tools == ['chat__post_message', 'chat__read_channel', 'tasks__create_task', 'tasks__list_tasks', 'tasks__move_task'], tools)
    out = a.evaluate("__hatch.plugins.agentTools.all().find(t => t.id === 'chat__post_message').run({ channel: 'general', text: 'From the AI' })")
    check('a tool runs in the sandbox and answers', out == 'Posted to #general.', out)
    check('and wrote the note', 'From the AI' in (read(a, day) or ''))
    check('instructions reach the chat', a.evaluate("__hatch.plugins.instructions.all().length") == 2)

    # Live: a second window gets "typing" from the first
    bp = ctx.new_page(); bp.on('pageerror', lambda e: errors.append(str(e)))
    bp.goto(URL); bp.wait_for_selector('.h-editor h1')
    bp.evaluate(INSTALL, {'plugins': PLUGINS, 'files': {}})
    # Already on from the first window (same device), so they start in the background: wait for the command
    bp.wait_for_function("__hatch.plugins.commands.all().some(c => c.pluginId === 'chat' && c.id === 'open')")
    bp.evaluate("__hatch.plugins.run('chat:open')"); bp.wait_for_selector('.h-plugin-view iframe.is-view', state='attached')
    bchat = bp.frame_locator('.h-plugin-view iframe')
    bchat.locator('#chat-text').wait_for()
    # It joins the channel a moment after drawing. "Typing" goes out at most every 2 seconds, so type for longer
    bp.wait_for_timeout(500)
    a.bring_to_front()
    chat.locator('#chat-text').type('typing here for a little while', delay=90)
    check('another window sees someone typing, live', wait_for(lambda: 'is typing' in bchat.locator('.chat-typing').inner_text()), bchat.locator('.chat-typing').inner_text())

    # Tasks: a board view per folder, moves change one property
    a.evaluate("__hatch.plugins.run('tasks:open')")
    a.wait_for_function("location.pathname === '/view/tasks/board/Tasks'")
    board = a.frame_locator('.h-plugin-view iframe')
    board.locator('.board-card').first.wait_for()
    # An opened view has the keyboard: keys go into its frame, not to Hatch's shortcuts
    check('an opened view gets the keyboard', wait_for(lambda: a.evaluate("document.activeElement?.matches('.h-plugin-view iframe')") and board.locator(':focus').count() > 0), a.evaluate("document.activeElement?.className"))
    cols = board.locator('.board-col h2').all_inner_texts()
    check('the board has a column per status with counts', [c.lower() for c in cols] == ['todo · 1', 'doing · 1', 'done · 0'], cols)
    board.get_by_role('button', name='Move Order lumber to doing').click()
    check('moving a card changes only its status', wait_for(lambda: read(a, 'Tasks/CAB-1 Order lumber.md') == '---\nid: CAB-1\nstatus: doing\nassignee: Alex\n---\nTwo by sixes.\n'), read(a, 'Tasks/CAB-1 Order lumber.md'))
    board.get_by_label('New task in done').fill('Paint the deck')
    board.get_by_label('New task in done').press('Enter')
    check('a new task takes the next id', wait_for(lambda: (read(a, 'Tasks/CAB-3 Paint the deck.md') or '').startswith('---\nid: CAB-3\nstatus: done\n')), read(a, 'Tasks/CAB-3 Paint the deck.md'))
    a.go_back()
    check('Back returns to the chat view', wait_for(lambda: a.evaluate('location.pathname') == '/view/chat/channel/general'))

    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        for theme in ('light', 'dark'):
            a.evaluate(f"__hatch.setTheme('{'hatch-dark' if theme == 'dark' else 'hatch-light'}')")
            a.wait_for_timeout(400)
            a.screenshot(path=f'{SHOTS}/chat-{theme}.png')
            a.evaluate("__hatch.plugins.run('tasks:open')"); a.wait_for_timeout(800)
            a.screenshot(path=f'{SHOTS}/tasks-{theme}.png')
            a.go_back(); a.wait_for_timeout(600)

    # Off: the address says so instead of "not found"
    a.evaluate("__hatch.plugins.setEnabled('chat', false)")
    check('with the plugin off, its address explains', wait_for(lambda: 'Chat is turned off' in a.inner_text('.h-main')), a.inner_text('.h-main')[:200])
    check('and its tools leave the chat', 'chat__post_message' not in a.evaluate("__hatch.plugins.agentTools.all().map(t => t.id)"))

    check('no page errors', not errors, '; '.join(errors))
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
