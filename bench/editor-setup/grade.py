"""Scores one finished app: builds it, opens it in a browser and checks what the task asked for.

Usage: python3 grade.py <app folder>   (prints one JSON line: {"score", "max", "checks"})
"""
import json
import socket
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
from hatch_browser import launch  # noqa: E402

APP = Path(sys.argv[1]).resolve()
NOTE = (Path(__file__).parent / 'template/src/note.md').read_text()
EDIT_AFTER = 'We leave on Friday morning.'
ADDED = ' Extra words.'
checks = []

def check(name, weight, ok, detail=''):
    checks.append({'name': name, 'weight': weight, 'ok': bool(ok), 'detail': '' if ok else str(detail)[:300]})

built = subprocess.run(['npx', 'vite', 'build'], cwd=APP, capture_output=True, text=True, timeout=300)
check('npx vite build passes', 1, built.returncode == 0, built.stderr[-300:])
if built.returncode:
    print(json.dumps({'score': 0, 'max': 9, 'checks': checks}))
    sys.exit(0)

with socket.socket() as s:
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
server = subprocess.Popen(['npx', 'vite', 'preview', '--port', str(port), '--strictPort'], cwd=APP, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.5).close()
            break
        except OSError:
            time.sleep(0.25)
    url = f'http://127.0.0.1:{port}/'
    with sync_playwright() as pw:
        b = launch(pw, args=['--no-sandbox'])
        p = b.new_page()
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        p.goto(url)
        p.wait_for_timeout(1500)
        editable = p.query_selector('[contenteditable="true"]')
        text = p.inner_text('body')
        check('the editor shows the note', 1, editable and 'Trip plan' in text and 'Pack the tent' in text and 'Ridge trail' in text, text[:200])
        check('task list, table and code block render as such', 1, editable and p.evaluate("""() => {
            const ed = document.querySelector('[contenteditable="true"]')
            const box = ed.querySelector('input[type=checkbox], [role=checkbox], [data-checked], [data-type="taskItem"]')
            return !!(box && ed.querySelector('table') && ed.querySelector('pre'))
        }"""))
        saved_md = None
        if editable:
            # Click at the end of the first paragraph and type
            p.evaluate(f"""() => {{
                const ed = document.querySelector('[contenteditable="true"]')
                const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
                let n
                while ((n = w.nextNode())) if (n.textContent.includes({json.dumps(EDIT_AFTER)})) break
                const r = document.createRange()
                const at = n.textContent.indexOf({json.dumps(EDIT_AFTER)}) + {len(EDIT_AFTER)}
                r.setStart(n, at); r.collapse(true)
                ed.focus()
                const s = getSelection(); s.removeAllRanges(); s.addRange(r)
            }}""")
            p.keyboard.type(ADDED)
            p.wait_for_timeout(1500)
            saved_md = p.evaluate("localStorage.getItem('note')")
            check('saves to localStorage "note" as Markdown, not HTML', 1, saved_md and saved_md.lstrip().startswith('# Trip plan') and '<p>' not in saved_md and '<table' not in saved_md, (saved_md or '')[:200])
            expected = NOTE.replace(EDIT_AFTER, EDIT_AFTER + ADDED, 1)
            check('the saved Markdown is the note, changed only where typed', 1, saved_md is not None and saved_md.rstrip('\n') == expected.rstrip('\n'), (saved_md or '')[:400])
            p.reload()
            p.wait_for_timeout(1500)
            check('a reload shows the saved text', 2, 'Extra words.' in p.inner_text('body'))
            # Bold with the keyboard: select "Lake" and press Ctrl+B
            p.evaluate("""() => {
                const ed = document.querySelector('[contenteditable="true"]')
                const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
                let n
                while ((n = w.nextNode())) if (n.textContent.includes('Friday')) break
                const r = document.createRange()
                const at = n.textContent.indexOf('Friday')
                r.setStart(n, at); r.setEnd(n, at + 6)
                ed.focus()
                const s = getSelection(); s.removeAllRanges(); s.addRange(r)
            }""")
            p.keyboard.press('Control+b')
            p.wait_for_timeout(1200)
            md = p.evaluate("localStorage.getItem('note')") or ''
            check('Ctrl+B makes bold, saved as **bold**', 1, '**Friday**' in md or '__Friday__' in md, md[:200])
        check('no errors in the console', 1, not errors, errors[:3])
        b.close()
finally:
    server.terminate()

score = sum(c['weight'] for c in checks if c['ok'])
print(json.dumps({'score': score, 'max': 9, 'checks': checks}))
