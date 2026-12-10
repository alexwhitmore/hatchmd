"""A finger's tap does what it was aimed at, on a phone.

A tap is a touch, then a mousemove, mousedown, mouseup and click at the same spot. Two ways it goes wrong:
- The thing under the finger moves between those events (a list scrolls back to its top, a menu is placed
  again), so the press lands on another row: tap Table in the / menu, get a diagram.
- An action runs on mousedown and puts something new under the finger (a picker, a new block, another
  note), and the click that ends the same tap lands on that.

Every tap here is checked both ways: what it made is what was tapped, and the click that ended the tap
landed on the element the finger went down on.

Usage: python3 scripts/e2e-touch-taps.py <url>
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

# The keyboard laid over the page, as on an iPhone: visualViewport gets shorter, the window doesn't
FAKE_KEYBOARD = '''(() => {
  const real = window.visualViewport
  const fake = new EventTarget()
  let kb = 0
  for (const k of ['offsetLeft', 'offsetTop', 'width', 'scale', 'pageLeft', 'pageTop']) Object.defineProperty(fake, k, { get: () => real[k] })
  Object.defineProperty(fake, 'height', { get: () => real.height - kb })
  window.__keyboard = (n) => { kb = n; fake.dispatchEvent(new Event('resize')) }
  Object.defineProperty(window, 'visualViewport', { get: () => fake, configurable: true })
})()'''

# A click that ends a tap somewhere other than where the finger went down
STRAY_CLICKS = '''(() => {
  window.__stray = []
  let down = null
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') down = e.target }, true)
  addEventListener('click', (e) => {
    if (!down) return
    const t = e.target
    const same = down === t || (down.isConnected && down.contains(t)) || (t instanceof Node && t.contains(down))
    if (!same) window.__stray.push({ down: (down.textContent || down.className || '').trim().slice(0, 40), click: (t.textContent || t.className || '').trim().slice(0, 40) })
    down = null
  }, true)
})()'''

# Put the caret at the end of the first paragraph with text
CARET = '''() => {
  const p = [...document.querySelectorAll('.ProseMirror.h-editor > p')].find((x) => x.textContent.trim())
  // Focus first: the editor puts back its own selection when it takes the focus
  p.closest('.ProseMirror').focus()
  const r = document.createRange(); r.selectNodeContents(p); r.collapse(false)
  const s = getSelection(); s.removeAllRanges(); s.addRange(r)
}'''

# What the caret sits in after a pick
AT_CARET = '''() => {
  const n = getSelection().anchorNode
  const el = n && (n.nodeType === 1 ? n : n.parentElement)
  return {
    table: !!el?.closest('table'),
    callout: !!el?.closest('blockquote[data-callout], .h-callout, blockquote.callout'),
    quote: !!el?.closest('blockquote'),
    h2: !!el?.closest('h2'),
    h3: !!el?.closest('h3'),
    ul: !!el?.closest('ul'),
    ol: !!el?.closest('ol'),
    code: !!el?.closest('pre'),
    hr: document.querySelectorAll('.ProseMirror.h-editor hr').length,
  }
}'''

# Each / menu item, and what the caret should be in once it's tapped. Later ones need the list scrolled first
ITEMS = [
    ('Heading 2', lambda a, b: a['h2']),
    ('Heading 3', lambda a, b: a['h3']),
    ('Bulleted list', lambda a, b: a['ul'] and not a['ol']),
    ('Numbered list', lambda a, b: a['ol']),
    ('Quote', lambda a, b: a['quote']),
    ('Code block', lambda a, b: a['code']),
    ('Divider', lambda a, b: a['hr'] == b['hr'] + 1),
    ('Table', lambda a, b: a['table']),
]

def phone(b):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=1)
    ctx.add_init_script(FAKE_KEYBOARD)
    ctx.add_init_script(STRAY_CLICKS)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor'); p.wait_for_timeout(500)
    return ctx, p, errors

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])

    # 1. The / menu: each item, tapped with the list scrolled to it, makes that block and nothing else
    for name, made in ITEMS:
        ctx, p, errors = phone(b)
        p.evaluate(CARET); p.evaluate('__keyboard(336)'); p.wait_for_timeout(200)
        before = p.evaluate(AT_CARET)
        p.keyboard.press('Enter'); p.keyboard.type('/'); p.wait_for_selector('.h-slash:not([hidden])'); p.wait_for_timeout(150)
        row = p.locator('.h-slash:not([hidden]) .h-slash-item', has_text=name).first
        row.scroll_into_view_if_needed(); p.wait_for_timeout(150)
        row.tap(); p.wait_for_timeout(400)
        after = p.evaluate(AT_CARET)
        check(f'/ menu: tapping {name} makes {name}', made(after, before), after)
        check(f'/ menu: the tap on {name} ends where it started', p.evaluate('window.__stray') == [], p.evaluate('window.__stray'))
        check(f'/ menu: closed after {name}', p.locator('.h-slash:not([hidden])').count() == 0)
        check(f'/ menu: no page errors with {name}', not errors, errors)
        ctx.close()

    # 2. A highlight that moves while the finger is down doesn't move the list: a tap's mousemove leaves it be
    ctx, p, errors = phone(b)
    p.evaluate(CARET); p.evaluate('__keyboard(336)'); p.wait_for_timeout(200)
    p.keyboard.press('Enter'); p.keyboard.type('/'); p.wait_for_selector('.h-slash:not([hidden])'); p.wait_for_timeout(150)
    p.evaluate("document.querySelector('.h-slash:not([hidden])').scrollTop = 400"); p.wait_for_timeout(100)
    p.evaluate('__keyboard(330)'); p.wait_for_timeout(150)
    check('/ menu: the list keeps its place when the keyboard moves', p.evaluate("document.querySelector('.h-slash:not([hidden])').scrollTop") > 300)
    ctx.close()

    # 3. [[ suggestions: a tapped note is the one linked
    ctx, p, errors = phone(b)
    p.evaluate(CARET); p.evaluate('__keyboard(336)'); p.wait_for_timeout(200)
    p.keyboard.type(' [['); p.wait_for_selector('.h-slash:not([hidden]) .h-slash-item'); p.wait_for_timeout(150)
    rows = p.locator('.h-slash:not([hidden]) .h-slash-item')
    target = rows.nth(min(2, rows.count() - 1))
    want = target.inner_text().split('\n')[0].strip()
    target.tap(); p.wait_for_timeout(400)
    got = p.evaluate("(() => { const n = getSelection().anchorNode; const el = n && (n.nodeType === 1 ? n : n.parentElement); const p = el?.closest('p'); const ls = p ? [...p.querySelectorAll('[data-target]')] : []; return ls.length ? ls[ls.length - 1].textContent : null })()")
    check('[[ suggestions: the tapped note is linked', got is not None and want.startswith(got or '\0'), (want, got))
    check('[[ suggestions: the tap ends where it started', p.evaluate('window.__stray') == [], p.evaluate('window.__stray'))
    ctx.close()

    # 4. Links: a tap opens, a long-press picks the link to edit and opens nothing
    def hold(p, box, ms=700):
        cdp = p.context.new_cdp_session(p)
        x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y}]})
        p.wait_for_timeout(ms)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        p.wait_for_timeout(400)
    NAME = "document.querySelector('.h-topbar-name')?.textContent"
    ctx, p, errors = phone(b)
    start = p.evaluate(NAME)
    link = p.locator('.ProseMirror .h-wikilink:not(.unresolved)').first
    to = link.get_attribute('data-target')
    hold(p, link.bounding_box())
    check('a long-pressed note link stays on this note', p.evaluate(NAME) == start, (start, p.evaluate(NAME)))
    check('and picks the link, so its toolbar shows', p.locator('.h-bubble:not([hidden])').count() == 1)
    p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(300)
    link.tap(); p.wait_for_timeout(600)
    now = p.evaluate(NAME)
    check('a tapped note link opens the note', now != start and to.split('/')[-1].replace('.md', '') in (now or ''), (to, now))
    check('the tap on a note link ends where it started', p.evaluate('window.__stray') == [], p.evaluate('window.__stray'))
    ctx.close()

    # A web link: a tap opens it in the browser
    ctx, p, errors = phone(b)
    p.evaluate("() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null } }")
    p.evaluate(CARET)
    p.evaluate('''() => { const d = new DataTransfer(); d.setData('text/html', ' <a href="https://example.com/x">site</a>'); d.setData('text/plain', ' site')
      document.querySelector('.ProseMirror.h-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) }''')
    p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(300)
    a = p.locator('.ProseMirror a[href="https://example.com/x"]').first
    hold(p, a.bounding_box())
    check('a long-pressed web link opens nothing', p.evaluate('window.__opened') == [], p.evaluate('window.__opened'))
    p.evaluate("document.activeElement.blur()"); p.wait_for_timeout(300)
    a.tap(); p.wait_for_timeout(400)
    check('a tapped web link opens in the browser', p.evaluate('window.__opened') == ['https://example.com/x'], p.evaluate('window.__opened'))
    ctx.close()

    # 5. A page row (a note link alone on its line, what /page writes): a tap beside the title opens the page
    ctx, p, errors = phone(b)
    to = p.locator('.ProseMirror .h-wikilink:not(.unresolved)').first.get_attribute('data-target')
    p.evaluate(f"__hatch.editor.setMarkdown({json.dumps(f'# Note{chr(10)}{chr(10)}First line.{chr(10)}{chr(10)}[[{to}]]{chr(10)}{chr(10)}After.{chr(10)}')})"); p.wait_for_timeout(300)
    p.evaluate("document.activeElement?.blur()"); p.wait_for_timeout(200)
    start = p.evaluate(NAME)
    x, y = p.evaluate("(() => { const r = document.querySelector('p.h-page-block .h-wikilink').getBoundingClientRect(); return [r.right + 60, r.top + r.height / 2] })()")
    p.touchscreen.tap(x, y); p.wait_for_timeout(600)
    now = p.evaluate(NAME)
    check('a tap on a page row beside its title opens the page', now != start and to.split('/')[-1].replace('.md', '') in (now or ''), (to, now))
    ctx.close()

    # 6. Enter with a page row picked (long-press) adds a line after it, the link stays
    ctx, p, errors = phone(b)
    p.evaluate(f"__hatch.editor.setMarkdown({json.dumps(f'# Note{chr(10)}{chr(10)}[[{to}]]{chr(10)}')})"); p.wait_for_timeout(300)
    p.evaluate("document.activeElement?.blur()"); p.wait_for_timeout(200)
    hold(p, p.locator('p.h-page-block .h-wikilink').bounding_box())
    p.keyboard.press('Enter'); p.keyboard.type('next')
    got = p.evaluate('__hatch.editor.getMarkdown()')
    check('Enter on a picked page row keeps the link and starts a line after it', got == f'# Note\n\n[[{to}]]\n\nnext\n', got)
    ctx.close()

    # 7. A new subpage's title, typed and then left with a swipe back, renames the subpage and never its parent
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=1)
    p = ctx.new_page(); p.goto(URL); p.wait_for_selector('.h-editor'); p.wait_for_timeout(500)
    p.evaluate("(async () => { const n = await __hatch.state.vault.create('', 'Untitled', 'Parent.\\n'); __hatch.open(n.path) })()"); p.wait_for_timeout(600)
    parent = p.evaluate('__hatch.activeFile()')
    p.evaluate('__hatch.newSubpage()'); p.wait_for_timeout(800)
    child = p.evaluate('__hatch.activeFile()')
    p.locator('.h-inline-title').fill('Child page'); p.wait_for_timeout(100)
    p.evaluate('__hatch.goBack()'); p.wait_for_timeout(300)
    p.evaluate('document.activeElement?.blur()'); p.wait_for_timeout(800)
    paths = p.evaluate("JSON.stringify(__hatch.state.tree)")
    check('a subpage title typed before a swipe back keeps the parent\'s name', f'"{parent}"' in paths, parent)
    check('and renames the subpage', f'"{child.rsplit("/", 1)[0]}/Child page.md"' in paths, child)
    ctx.close()

    # 8. A code block at the note's end: Enter on two empty lines leaves it (a phone has no Shift or Mod key)
    ctx, p, errors = phone(b)
    p.evaluate("__hatch.editor.setMarkdown('# Note\\n\\n```js\\nlet x = 1\\n```\\n')"); p.wait_for_timeout(300)
    p.locator('.ProseMirror pre').tap(); p.wait_for_timeout(200)
    p.evaluate("(() => { const v = __hatch.editor.view; const s = v.state.selection.$from; const end = s.end(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(end)))) })()")
    for _ in range(3): p.keyboard.press('Enter')
    p.keyboard.type('out')
    got = p.evaluate('__hatch.editor.getMarkdown()')
    check('Enter three times at the end of a code block starts a line after it', got == '# Note\n\n```js\nlet x = 1\n```\n\nout\n', got)
    ctx.close()

    # 9. The picture picker's input is in the page while it's open: iOS dropped a detached one, and the first pick was lost
    ctx, p, errors = phone(b)
    p.evaluate("() => { window.__picker = []; HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__picker.push(this.isConnected) } }")
    p.evaluate(CARET); p.evaluate('__keyboard(336)'); p.wait_for_timeout(200)
    p.keyboard.press('Enter'); p.keyboard.type('/image'); p.wait_for_selector('.h-slash:not([hidden]) .h-slash-item'); p.wait_for_timeout(150)
    p.locator('.h-slash:not([hidden]) .h-slash-item', has_text='Image').first.tap(); p.wait_for_timeout(300)
    check('the picture picker opens from a file input that is in the page', p.evaluate('window.__picker') == [True], p.evaluate('window.__picker'))
    ctx.close()

    b.close()

print('\nall passed' if not failures else f'\n{len(failures)} failed')
sys.exit(1 if failures else 0)
