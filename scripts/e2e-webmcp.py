"""WebMCP: the AI built into the browser gets Hatch's tools (packages/app/src/ai/webmcp.ts).

Runs Chromium with WebMCP on (--enable-features=WebMCP, what chrome://flags/#enable-webmcp-testing
turns on) and calls the tools the way a browser's agent does, through document.modelContext:
search and read notes, the open note and its selection, open, create and edit notes (undo takes an
edit back), commands, the Privacy switch taking the tools away and giving them back, and nothing at
all in a browser without WebMCP.

Usage: python3 scripts/e2e-webmcp.py <url> [screenshot dir]
"""
import json
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

TOOLS = "(async () => (await document.modelContext.getTools()).map((t) => t.name).sort())()"
def call(p, name, args=None):
    """Run a tool as the browser's agent would. Returns [ok, text]"""
    return p.evaluate("""async ([name, args]) => {
      const tool = (await document.modelContext.getTools()).find((t) => t.name === name)
      if (!tool) return [false, 'no tool ' + name]
      try {
        const out = await document.modelContext.executeTool(tool, args)
        return [!String(out).startsWith('Error: '), out]
      } catch (e) { return [false, String(e.message || e)] }
    }""", [name, args or {}])

def wait_tools(p, want):
    for _ in range(50):
        names = p.evaluate(TOOLS)
        if want(names): return names
        p.wait_for_timeout(100)
    return p.evaluate(TOOLS)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox', '--enable-features=WebMCP'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(BASE + '/?e2e')
    p.wait_for_selector('.h-editor')
    names = wait_tools(p, lambda n: 'edit_note' in n)
    want = ['backlinks', 'create_note', 'edit_note', 'get_open_note', 'list_commands', 'list_notes', 'open_note', 'read_note', 'run_command', 'search_notes']
    check('the browser gets the vault, note and command tools', all(n in names for n in want), names)
    annotations = p.evaluate("""async () => Object.fromEntries((await document.modelContext.getTools()).map((t) => [t.name, t.annotations]))""")
    check('reading tools say they only read, and that notes are untrusted text', annotations['read_note']['readOnlyHint'] and annotations['read_note']['untrustedContentHint'], annotations['read_note'])
    check('writing tools do not say they only read', not annotations['edit_note']['readOnlyHint'], annotations['edit_note'])

    ok, out = call(p, 'search_notes', {'query': 'cabin'})
    check('search_notes finds the cabin note', ok and 'Projects/Cabin.md' in out, out)
    ok, out = call(p, 'read_note', {'note': 'Cabin'})
    check('read_note reads a note by name', ok and out.startswith('---') or '# ' in out, out[:200])
    ok, out = call(p, 'read_note', {'note': 'No such thing'})
    check('a note that is not there is a tool error that says what to do', not ok and 'search_notes' in out, out)
    ok, out = call(p, 'list_notes', {'folder': 'Projects'})
    check('list_notes lists a folder', ok and 'Solar sizing' in out, out[:200])

    ok, out = call(p, 'open_note', {'note': 'Cabin'})
    p.wait_for_function("__hatch.state.activePath === 'Projects/Cabin.md' && !!document.querySelector('.h-editor p')")
    check('open_note shows the note', ok and p.evaluate('__hatch.state.activePath') == 'Projects/Cabin.md', out)
    # Select a paragraph, as the person would, then ask for the open note
    para = p.locator('.h-editor p').first
    para.click(click_count=3)
    said = para.inner_text().strip()
    ok, out = call(p, 'get_open_note')
    open_note = json.loads(out) if ok else {}
    check('get_open_note gives the path, the text and the selection', open_note.get('path') == 'Projects/Cabin.md' and said[:20] in (open_note.get('selection') or '') and said[:20] in (open_note.get('text') or ''), out[:300])

    ok, out = call(p, 'create_note', {'path': 'Projects/Porch plan', 'content': '# Porch plan\n\n- [ ] Measure the deck\n'})
    p.wait_for_function("document.querySelector('.h-editor')?.textContent.includes('Measure the deck')")
    check('create_note makes the note and opens it', ok and p.evaluate('__hatch.state.activePath') == 'Projects/Porch plan.md', out)
    ok, out = call(p, 'create_note', {'path': 'Projects/Porch plan.md', 'content': 'again'})
    check('it will not make one that is there already', not ok and 'already exists' in out, out)

    ok, out = call(p, 'edit_note', {'note': 'Porch plan', 'append': '- [ ] Buy screws'})
    p.wait_for_function("document.querySelector('.h-editor').textContent.includes('Buy screws')")
    check('edit_note appends, and the open note shows it at once', ok, out)
    # Edits close together are one undo step, as typing is. An agent's next call comes later than this
    p.wait_for_timeout(700)
    ok, out = call(p, 'edit_note', {'note': 'Porch plan', 'find': 'Measure the deck', 'replace': 'Measure the porch'})
    p.wait_for_function("document.querySelector('.h-editor').textContent.includes('Measure the porch')")
    check('edit_note finds and replaces', ok, out)
    ok, out = call(p, 'edit_note', {'note': 'Porch plan', 'append': 'x', 'content': 'y'})
    check('edit_note takes one way of changing at a time', not ok and 'Give one of' in out, out)
    ok, out = call(p, 'edit_note', {'note': 'Porch plan', 'find': 'not in the note', 'replace': 'x'})
    check('a find that is not there is a tool error', not ok and 'not in the note' in out, out)
    p.locator('.h-editor').click()
    p.keyboard.press('Control+z')
    p.wait_for_function("document.querySelector('.h-editor').textContent.includes('Measure the deck')")
    check('undo takes the agent\'s edit back', 'Buy screws' in p.locator('.h-editor').inner_text())
    ok, out = call(p, 'read_note', {'note': 'Porch plan'})
    check('the note on disk follows', ok and 'Buy screws' in out, out)

    ok, out = call(p, 'list_commands', {'query': 'outline'})
    check('list_commands lists commands with their ids', ok and 'app:outline' in out, out)
    ok, out = call(p, 'list_commands')
    check('commands that send, export or unlock are not offered', ok and all(c not in out for c in ['careers:email', 'app:vault', 'app:export-pdf', 'app:pull-inbox', 'note:lock']), out)
    ok, out = call(p, 'run_command', {'id': 'app:outline'})
    p.wait_for_function("__hatch.state.panel === 'outline:outline'")
    check('run_command runs it', ok, out)
    ok, out = call(p, 'run_command', {'id': 'app:nope'})
    check('a command that is not there is a tool error', not ok and 'list_commands' in out, out)

    p.goto(BASE + '/?e2e#/settings/privacy')
    p.wait_for_selector('.h-privacy')
    switch = p.locator('.h-privacy [role="switch"][aria-label="Let your browser\'s AI use Hatch"]')
    check('Privacy has a switch for it, on', switch.get_attribute('aria-checked') == 'true')
    if SHOTS: p.screenshot(path=f'{SHOTS}/webmcp-privacy.png')
    other = ctx.new_page()
    other.goto(BASE + '/?e2e'); other.wait_for_selector('.h-editor')
    wait_tools(other, lambda n: 'edit_note' in n)
    switch.click()
    check('turning it off takes the tools away', wait_tools(p, lambda n: not n) == [])
    check('in the other open tabs too', wait_tools(other, lambda n: not n) == [])
    switch.click()
    check('and on gives them back', 'edit_note' in wait_tools(p, lambda n: 'edit_note' in n) and 'edit_note' in wait_tools(other, lambda n: 'edit_note' in n))
    check('no page errors', not errors, errors)
    b.close()

    # A browser without WebMCP: no tools, no switch, no errors
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(BASE + '/?e2e#/settings/privacy')
    p.wait_for_selector('.h-privacy')
    check('without WebMCP there is no switch to show', 'browser\'s AI' not in p.locator('.h-privacy').inner_text())
    check('and no page errors', not errors, errors)
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nall passed')
