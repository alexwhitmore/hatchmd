"""A click or a tap below the note's last block starts a new line there, whatever that block is.

Without it the caret went into the nearest block: below a table, code or a diagram a tap opened that block, and
on a phone there was no way to write after it. Each kind of last block is tried with a mouse on a desktop and a
finger on a phone, in the editor's own space under the text and further down the page. What is typed then lands
on a new line after the block, the block is unchanged, and a second press reuses that line.

Usage: python3 scripts/e2e-line-below.py <url>
"""
import json
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

LAST = {
    'text': 'Hello there.',
    'heading': '## A heading',
    'list': '- one\n- two',
    'task': '- [ ] a task',
    'quote': '> A quote',
    'callout': '> [!note]\n> A callout',
    'table': '| a | b |\n| - | - |\n| 1 | 2 |',
    'code': '```js\nlet x = 1\n```',
    'math': '$$\nx^2\n$$',
    'divider': '---',
    'picture': '![](data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==)',
    'diagram': '```mermaid\ngraph TD\nA-->B\n```',
}

STRAY = '''(() => {
  window.__stray = []
  let down = null
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') down = e.target }, true)
  addEventListener('click', (e) => {
    if (!down) return
    const t = e.target
    if (!(down === t || (down.isConnected && down.contains(t)) || (t instanceof Node && t.contains(down)))) window.__stray.push(String(t.className))
    down = null
  }, true)
})()'''

def page(b, phone):
    if phone:
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=1)
        ctx.add_init_script(STRAY)
    else:
        ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor'); p.wait_for_timeout(400)
    return ctx, p, errors

def press(p, phone, x, y):
    if phone: p.touchscreen.tap(x, y)
    else: p.mouse.click(x, y)
    p.wait_for_timeout(250)

# Where to press: just under the last block (the editor's own space), and lower on the page, above any mentions
SPOTS = {
    'just under it': "(() => { const e = document.querySelector('.ProseMirror.h-editor'); const l = e.lastElementChild.getBoundingClientRect(); return [l.left + 40, l.bottom + 24] })()",
    'further down the page': "(() => { const e = document.querySelector('.ProseMirror.h-editor').getBoundingClientRect(); return [e.left + 40, e.bottom + 30] })()",
}

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for phone in (False, True):
        device = 'phone' if phone else 'desktop'
        ctx, p, errors = page(b, phone)
        for kind, md in LAST.items():
            for spot, where in SPOTS.items():
                src = f'# Note\n\nFirst line.\n\n{md}\n'
                p.evaluate(f'__hatch.editor.setMarkdown({json.dumps(src)})'); p.wait_for_timeout(250)
                # A diagram is drawn a moment later, and grows when it is
                if kind == 'diagram': p.wait_for_selector('.h-rendered-mermaid svg'); p.wait_for_timeout(200)
                if phone: p.evaluate('window.__stray = []')
                p.evaluate('document.activeElement?.blur()'); p.wait_for_timeout(100)
                x, y = p.evaluate(where)
                press(p, phone, x, y)
                p.keyboard.type('After')
                p.wait_for_timeout(150)
                got = p.evaluate('__hatch.editor.getMarkdown()')
                check(f'{device}, {spot} a {kind}: typing starts a new line after it', got == src + '\nAfter\n', got[-60:])
                if spot == 'just under it':
                    # A second press reuses the empty line instead of adding another
                    p.keyboard.press('End')
                    for _ in range(5): p.keyboard.press('Backspace')
                    p.evaluate('document.activeElement?.blur()'); p.wait_for_timeout(100)
                    x, y = p.evaluate(where)
                    press(p, phone, x, y)
                    press(p, phone, x, y)
                    empties = p.evaluate("[...document.querySelectorAll('.ProseMirror.h-editor > p')].filter((x) => !x.textContent.trim() && !x.querySelector('img')).length")
                    check(f'{device}, {spot} a {kind}: pressing again adds no second line', empties == 1, empties)
                if phone: check(f'{device}, {spot} a {kind}: the tap ends where it started', p.evaluate('window.__stray') == [], p.evaluate('window.__stray'))
                check(f'{device}, {spot} a {kind}: no page errors', not errors, errors)
        ctx.close()

    # A press inside the text still puts the caret there, not on a new line
    ctx, p, errors = page(b, False)
    src = '# Note\n\nFirst line.\n\nLast line.\n'
    p.evaluate(f'__hatch.editor.setMarkdown({json.dumps(src)})'); p.wait_for_timeout(250)
    p.locator('.ProseMirror.h-editor > p', has_text='Last line.').click()
    p.keyboard.press('End'); p.keyboard.type('!')
    check('a click in the last line still edits that line', p.evaluate('__hatch.editor.getMarkdown()') == src.replace('Last line.', 'Last line.!'), p.evaluate('__hatch.editor.getMarkdown()'))
    ctx.close()

    b.close()

print('\nall passed' if not failures else f'\n{len(failures)} failed')
sys.exit(1 if failures else 0)
