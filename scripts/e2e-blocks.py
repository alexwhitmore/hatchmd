"""Components: ```chart, ```progress, ```tabs and friends render, mark problems, and suggest as you type.

Usage: python3 scripts/e2e-blocks.py <url> [screenshot-dir]
"""
import json, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=8):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(150)
    return False
def to_end(p):
    p.evaluate("(() => { const v = __hatch.editor.view; const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.atEnd(v.state.doc))); v.focus() })()")
def new_line_at_end(p):
    to_end(p)
    p.keyboard.press('Control+Enter' if p.evaluate("__hatch.editor.view.state.selection.$from.parent.type.spec.code === true") else 'Enter')
def close_suggest(p):
    # Escape closes open suggestions. With none open it leaves the component, so only press it for them
    if p.evaluate("!!document.querySelector('.hb-suggest:not([hidden])')"): p.keyboard.press('Escape')
read = lambda p, path: p.evaluate(f"__hatch.state.vault.fs.readText({json.dumps(path)})")

NOTE = '''# Launch

```toc
depth: 2
```

## Progress

```progress
label: Chapters
value: 7
max: 12
```

```chart
type: bar
labels: [Mon, Tue, Wed]
series:
  - title: Pages
    data: [12, 30, 8]
```

## Platforms

```tabs
tab: Mac
Use **brew**. See [[Welcome]].
tab: Linux
Use apt.
```

```button
text: Read more
link: "[[Welcome]]"
```
'''

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 900}, device_scale_factor=2 if SHOTS else 1)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.state.vault.write('Launch.md', {json.dumps(NOTE)}).then(() => __hatch.open('Launch.md'))")
    p.wait_for_selector('.hb-chart')
    check('each component renders', all(p.locator(s).count() == 1 for s in ['.hb-toc', '.hb-progress', '.hb-chart', '.hb-tabs', '.hb-button']))
    check('the contents list the headings', p.inner_text('.hb-toc') .count('\n') >= 2 and 'Platforms' in p.inner_text('.hb-toc'))
    check('the progress bar is labelled', p.get_attribute('[role=progressbar]', 'aria-valuenow') == '7')
    check('tab text is Markdown', p.locator('.hb-tabs strong', has_text='brew').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-rendered.png', full_page=True)
    p.click('.hb-tabs [role=tab]:has-text("Linux")')
    check('tabs switch', p.is_visible('.hb-tabs [role=tabpanel]:has-text("apt")') and not p.is_visible('.hb-tabs [role=tabpanel]:has-text("brew")'))
    check('the source stays hidden after a tab click', not p.locator('.h-rendered-block.editing').count())
    # Editing a tab keeps it open
    p.evaluate("(() => { const v = __hatch.editor.view; let at = -1; v.state.doc.descendants((n, pos) => { if (n.attrs?.lang === 'tabs') at = pos + n.nodeSize - 1 }); const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.near(v.state.doc.resolve(at)))); v.focus() })()")
    p.keyboard.type(' Or snap.')
    check('the open tab stays open while its source changes', wait_true(p, "[...document.querySelectorAll('.hb-tabs [role=tabpanel]')].find(x => !x.hidden)?.innerText.includes('snap')"))
    # Headings added later show up in the contents
    new_line_at_end(p)
    p.keyboard.type('## Afterword')
    check('the contents follow new headings', wait_true(p, "document.querySelector('.hb-toc').innerText.includes('Afterword')"))

    # Clicking the chart opens its source; a typo is marked with a reason
    p.click('.hb-chart')
    check('clicking shows the source', p.locator('.h-rendered-block.editing pre[data-lang=chart]').count() == 1)
    p.keyboard.type('colr: red\n')
    check('an unknown key is marked', wait_true(p, "!!document.querySelector('.hb-diag-warning') && document.querySelector('.hb-diags').innerText.includes('has no \"colr\"')"), p.evaluate("document.querySelector('.hb-diags')?.innerText"))

    # Suggestions: a value after a key, then a key on a new line
    p.keyboard.type('title: x\nbeginAt')
    check('keys are suggested as you type', wait_true(p, "[...document.querySelectorAll('.hb-suggest:not([hidden]) [role=option]')].some(o => o.innerText.includes('beginAtZero'))"))
    p.keyboard.press('Enter')
    check('values come up next', wait_true(p, "[...document.querySelectorAll('.hb-suggest:not([hidden]) [role=option]')].map(o => o.innerText.split('\\n')[0]).join() === 'true,false'"))
    if SHOTS: p.wait_for_timeout(400); p.screenshot(path=f'{SHOTS}/blocks-suggest.png')
    # Shown before typing: the first arrow press picks the first item
    p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown'); p.keyboard.press('Enter')
    close_suggest(p)
    p.wait_for_timeout(900)
    text = read(p, 'Launch.md')
    check('accepted suggestions are written', 'beginAtZero: false' in text, text)

    # A new line lists what can go there, and Enter still just starts a line
    p.keyboard.press('End'); p.keyboard.press('Enter')
    check('a new line suggests keys without typing', wait_true(p, "document.querySelectorAll('.hb-suggest:not([hidden]) [role=option]').length > 2"))
    check('nothing is preselected before an arrow key', p.evaluate("!document.querySelector('.hb-suggest:not([hidden]) [aria-selected=true]')"))
    p.keyboard.type('c')
    check('one letter is enough', wait_true(p, "[...document.querySelectorAll('.hb-suggest:not([hidden]) [role=option]')].some(o => o.innerText.startsWith('collection'))"))
    check('a half-typed key is not marked as a problem', p.evaluate("![...document.querySelectorAll('.hb-diag-msg')].some(m => m.innerText.includes('no \\u0022c\\u0022'))"), p.evaluate("document.querySelector('.hb-diags')?.innerText"))
    close_suggest(p); p.keyboard.press('Backspace')
    lines = "__hatch.editor.view.state.selection.$from.parent.textContent.split('\\n').length"
    before = p.evaluate(lines)
    p.keyboard.press('Enter')
    wait_true(p, "!!document.querySelector('.hb-suggest:not([hidden]) [role=option]')")
    p.keyboard.press('Enter')
    check('Enter on an untouched list starts a new line', wait_true(p, f"{lines} === {before + 2}"), p.evaluate(lines) - before)
    close_suggest(p)
    for _ in range(3): p.keyboard.press('Backspace')

    # ``` offers a plain code block first, and ```ts a code block in that language
    new_line_at_end(p)
    p.keyboard.type('```')
    check('``` offers a code block first', wait_true(p, "document.querySelector('.hb-suggest:not([hidden]) [role=option]')?.innerText.startsWith('code')"), p.evaluate("document.querySelector('.hb-suggest:not([hidden])')?.innerText"))
    p.keyboard.type('ts')
    wait_true(p, "document.querySelector('.hb-suggest:not([hidden]) [role=option]')?.innerText.startsWith('ts')")
    p.keyboard.press('Enter')
    check('```ts makes a TypeScript code block', wait_true(p, "(() => { const f = __hatch.editor.view.state.selection.$from; return f.parent.type.name === 'code_block' && f.parent.attrs.lang === 'ts' })()"))
    p.keyboard.type('const x = 1')
    p.keyboard.press('Escape')

    # Block names after ```
    new_line_at_end(p)
    p.keyboard.type('```prog')
    check('block names are suggested after ```', wait_true(p, "document.querySelector('.hb-suggest:not([hidden])')?.innerText.includes('progress')"), p.evaluate("(() => { const s = __hatch.editor.view.state; const f = s.selection.$from; return [f.parent.type.name, f.parent.textContent, f.depth, document.activeElement.className] })()"))
    p.keyboard.press('Enter')
    check('picking one inserts a working example', wait_true(p, "document.querySelectorAll('.hb-progress').length === 2"))

    # Form fields: types after an open bracket
    new_line_at_end(p)
    p.keyboard.type('/form')
    p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    p.keyboard.press('Enter')
    check('the slash menu inserts a form', wait_true(p, "!!document.querySelector('.hb-form')"))
    p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown'); p.keyboard.press('End')
    p.keyboard.press('Enter'); p.keyboard.type('- Budget (')
    check('field types are suggested', wait_true(p, "document.querySelector('.hb-suggest:not([hidden])')?.innerText.includes('checkbox')"))
    p.keyboard.press('Escape')

    # The button opens its note
    to_end(p)
    p.click('.hb-button')
    check('a button link opens the note', wait_true(p, "__hatch.state.activePath === 'Welcome.md'"), p.evaluate("[__hatch.state.activePath, document.querySelectorAll('.hb-button').length, document.querySelector('.hb-button')?.outerHTML]"))
    check('the app itself never navigates', p.evaluate("location.pathname") == '/Welcome' and len(p.context.pages) == 1, p.url)
    # A collection inside a note
    p.evaluate("Promise.all([['Dune','reading'],['Emma','done'],['Circe','reading']].map(([t, st]) => __hatch.state.vault.write('Books/' + t + '.md', '---\\nstatus: ' + st + '\\n---\\n# ' + t + '\\n')))")
    embed = '# Shelf\n\n```base\nfilters:\n  and:\n    - file.inFolder(\"Books\")\nviews:\n  - type: table\n    name: Reading\n    filters: status == \"reading\"\n    order: [file.name, status]\n  - type: table\n    name: All\n    order: [file.name, status]\n```\n\nAfter.\n'
    p.evaluate(f"__hatch.state.vault.write('Shelf.md', {json.dumps(embed)}).then(() => __hatch.open('Shelf.md'))")
    p.wait_for_selector('.h-base-embed .h-base-table', timeout=10000)
    check('a ```base block shows its collection', p.locator('.h-base-embed tbody tr').count() == 2, p.locator('.h-base-embed').inner_text())
    p.click('.h-base-embed [role=tab]:has-text("All")')
    check('its views switch', wait_true(p, "document.querySelectorAll('.h-base-embed tbody tr').length === 3"))
    check('the source stays hidden', not p.locator('.h-rendered-embed.editing').count())
    if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-embed.png')
    before = read(p, 'Shelf.md')
    # Sort from the header's menu
    p.click('.h-base-embed thead button:has-text("Name")')
    p.get_by_role('menuitem', name='Sort ascending').click()
    check('sorting reorders the rows', wait_true(p, "document.querySelector('.h-base-embed tbody th')?.innerText.trim() === 'Circe'"))
    p.wait_for_timeout(700)
    check('and never rewrites the block', read(p, 'Shelf.md') == before)
    p.click('.h-base-embed button[aria-label="Edit the collection\'s YAML"]')
    check('Edit YAML opens the source', wait_true(p, "!!document.querySelector('.h-rendered-embed.editing')"))
    check('a collection in a note has a Done button too', p.locator('.h-rendered-embed.editing .h-block-done').is_visible())
    p.keyboard.press('Escape')
    check('Escape closes the YAML of a collection', wait_true(p, "!document.querySelector('.h-rendered-embed.editing')"))
    p.click('.h-base-embed .h-base-newrow')
    check('New makes a note in the collection\'s folder', wait_true(p, "__hatch.state.activePath?.startsWith('Books/Untitled')"))

    # ![[Books.base#All]] draws the collection file in place, on the named view
    base = 'filters:\n  and:\n    - file.inFolder(\"Books\")\n    - file.ext == \"md\"\nviews:\n  - type: table\n    name: Reading\n    filters: status == \"reading\"\n  - type: table\n    name: All\n'
    p.evaluate(f"__hatch.state.vault.fs.writeText('Books.base', {json.dumps(base)}).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.state.vault.write('Embeds.md', '# Embeds\\n\\n![[Books.base#All]]\\n')).then(() => __hatch.open('Embeds.md'))")
    p.wait_for_selector('.h-embed-file .h-base-table', timeout=10000)
    check('![[x.base#View]] shows that view', p.locator('.h-embed-file [role=tab][aria-selected=true]').inner_text().strip() == 'All' and p.locator('.h-embed-file tbody tr').count() >= 3)
    p.click('.h-embed-file .h-base-embed-open')
    check('its name opens the collection', wait_true(p, "__hatch.state.activePath === 'Books.base'"))

    # A chart drawn from a collection follows its notes
    p.evaluate("__hatch.state.vault.write('Stats.md', '# Stats\\n\\n```chart\\ntype: bar\\ncollection: Books.base\\nview: All\\nx: status\\n```\\n').then(() => __hatch.open('Stats.md'))")
    check('a chart counts a collection\'s notes', wait_true(p, "[...document.querySelectorAll('.hb-chart tbody tr')].some(r => r.innerText.replace(/\\s+/g, ' ').trim() === 'reading 2')"), p.evaluate("document.querySelector('.h-rendered-block')?.innerText"))
    p.evaluate("__hatch.state.vault.write('Books/Emma.md', '---\\nstatus: reading\\n---\\n# Emma\\n')")
    check('and redraws when a note changes', wait_true(p, "[...document.querySelectorAll('.hb-chart tbody tr')].some(r => r.innerText.replace(/\\s+/g, ' ').trim() === 'reading 3')"), p.evaluate("document.querySelector('.hb-chart')?.innerText"))

    # A YouTube link as an image waits for a click before loading anything
    p.evaluate("__hatch.state.vault.write('Video.md', '# Video\\n\\n![Launch talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)\\n').then(() => __hatch.open('Video.md'))")
    p.wait_for_selector('.h-web-embed')
    check('a video waits for a click', p.locator('.h-web-embed iframe').count() == 0 and 'Launch talk' in p.inner_text('.h-web-embed'))
    p.route('https://www.youtube-nocookie.com/**', lambda r: r.fulfill(status=200, body='<p>player</p>', content_type='text/html'))
    p.focus('.h-web-play')
    p.keyboard.press('Enter')
    check('Enter loads the private player too', p.get_attribute('.h-web-embed iframe', 'src') == 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    check('the card stays until the player has drawn, then goes', wait_true(p, "!document.querySelector('.h-web-embed .h-web-play') && !document.querySelector('.h-web-embed iframe.h-web-loading')"))
    new_line_at_end(p)
    p.evaluate("(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://youtu.be/abcdefghijk'); __hatch.editor.view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()")
    check('pasting a YouTube link on its own line embeds it', wait_true(p, "document.querySelectorAll('.h-web-embed').length === 2"))
    p.wait_for_timeout(900)
    check('as plain Markdown', '![](https://youtu.be/abcdefghijk)' in read(p, 'Video.md'), read(p, 'Video.md'))
    check('the note text is untouched', '![Launch talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)' in read(p, 'Video.md'))

    # Any other web page given as an image becomes a link card
    p.route('https://example.com/**', lambda r: r.fulfill(status=200, body='<html>page</html>', content_type='text/html'))
    p.evaluate("__hatch.state.vault.write('Card.md', '# Card\\n\\n![](https://example.com/guide/)\\n').then(() => __hatch.open('Card.md'))")
    check('a web page becomes a link card', wait_true(p, "document.querySelector('.h-link-card .h-link-card-host')?.textContent === 'example.com'"))

    # ![[Note#Heading]] shows that part of the other note, and keeps up with it
    p.evaluate("__hatch.state.vault.write('Setup.md', '# Setup\\n\\n## Install\\n\\nRun **brew**. See [[Welcome]].\\n\\n## Later\\n\\nNot this.\\n').then(() => __hatch.state.vault.write('Uses.md', '# Uses\\n\\n![[Setup#Install]]\\n')).then(() => __hatch.open('Uses.md'))")
    p.wait_for_selector('.h-note-embed-body')
    body = p.inner_text('.h-note-embed-body')
    check('a section embed shows just that section', 'brew' in body and 'Not this' not in body, body)
    p.evaluate("__hatch.state.vault.write('Setup.md', '# Setup\\n\\n## Install\\n\\nRun **apt**.\\n')")
    check('and follows changes to it', wait_true(p, "document.querySelector('.h-note-embed-body')?.innerText.includes('apt')"))
    p.click('.h-note-embed-title')
    check('its title opens the note', wait_true(p, "__hatch.state.activePath === 'Setup.md'"))

    # The slash menu adds a collection of the notes next to this one
    p.evaluate("__hatch.open('Books/Dune.md')")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Dune')")
    new_line_at_end(p)
    p.keyboard.type('/collection')
    p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    p.keyboard.press('Enter')
    check('/collection lists the notes in this folder', wait_true(p, "document.querySelectorAll('.h-base-embed tbody tr').length >= 3"), p.evaluate("document.querySelector('.h-base-embed')?.innerText"))

    # Selected text: a toolbar over it, and Cmd+K links it with its own words
    new_line_at_end(p)
    p.keyboard.type('Read the docs today')
    p.keyboard.press('Shift+Home')
    check('selecting text shows the toolbar', wait_true(p, "!document.querySelector('.h-bubble').hidden && !!document.querySelector('.h-bubble [aria-label=Bold]')"))
    p.click('.h-bubble [aria-label=Bold]')
    p.keyboard.press('Control+k')
    check('Cmd+K opens the link field, not search', wait_true(p, "document.activeElement?.classList.contains('h-bubble-input')") and p.evaluate("!document.querySelector('dialog.h-palette[open]')"))
    p.keyboard.type('example.com/docs')
    p.keyboard.press('Enter')
    p.wait_for_timeout(900)
    text = read(p, 'Books/Dune.md')
    check('the link keeps the selected words', '**[Read the docs today](https://example.com/docs)**' in text or '[**Read the docs today**](https://example.com/docs)' in text, text[-200:])

    # A word linked to a note: the field says so, and a click on it brings the toolbar back to remove it
    new_line_at_end(p)
    p.keyboard.type('Ideas here')
    p.keyboard.press('Shift+Home')
    p.keyboard.press('Control+k')
    p.keyboard.type('test')
    check('the link field says it will link a new note', wait_true(p, "document.querySelector('.h-bubble-note.is-hint')?.textContent.includes('new note')"), p.evaluate("document.querySelector('.h-bubble')?.innerText"))
    p.keyboard.press('Enter')
    check('typing a name links a note', wait_true(p, "!!document.querySelector('.h-wikilink[data-target=test]')"))
    p.click('.h-wikilink[data-target=test]')
    check('clicking a note link shows Edit, Open and Remove', wait_true(p, "!document.querySelector('.h-bubble').hidden && !!document.querySelector('.h-bubble [aria-label=\"Remove link\"]')"))
    p.click('.h-bubble [aria-label="Remove link"]')
    p.wait_for_timeout(900)
    text = read(p, 'Books/Dune.md')
    check('removing a note link keeps its words', 'Ideas here' in text and '[[test' not in text, text[-120:])

    # The toolbar from the keyboard: Alt+F10 goes in, arrows move, Escape comes back
    sel = "(() => { const s = __hatch.editor.view.state.selection; return s.to - s.from })()"
    active = "document.activeElement?.getAttribute('aria-label')"
    new_line_at_end(p)
    p.keyboard.type('Keys work here')
    p.keyboard.press('Shift+Home')
    wait_true(p, "!document.querySelector('.h-bubble').hidden")
    check('toolbar buttons name their shortcuts', p.get_attribute('.h-bubble [aria-label=Bold]', 'aria-keyshortcuts') in ('Control+B', 'Meta+B'), p.get_attribute('.h-bubble [aria-label=Bold]', 'aria-keyshortcuts'))
    # The first stop depends on what's turned on (Ask AI, Send to AI come before Bold), so it's read, not assumed
    stops = "[...document.querySelectorAll('.h-bubble button:not(:disabled)')].map((b) => b.getAttribute('aria-label'))"
    labels = p.evaluate(stops)
    p.keyboard.press('Alt+F10')
    check('Alt+F10 moves into the toolbar', wait_true(p, f"{active} === {labels[0]!r}"), p.evaluate(active))
    p.keyboard.press('ArrowRight')
    check('arrow keys move between its buttons', p.evaluate(active) == labels[1], p.evaluate(active))
    for _ in range(labels.index('Italic') - 1): p.keyboard.press('ArrowRight')
    p.keyboard.press('Enter')
    check('a button pressed from the keyboard keeps focus', wait_true(p, f"{active} === 'Italic' && document.activeElement.getAttribute('aria-pressed') === 'true'"), p.evaluate(active))
    p.keyboard.press('End'); p.keyboard.press('ArrowRight')
    check('and they wrap around', p.evaluate(active) == labels[0], p.evaluate(active))
    p.keyboard.press('Escape')
    check('Escape goes back to the text', wait_true(p, "__hatch.editor.view.hasFocus()") and p.evaluate(sel) == 14 and p.evaluate("!document.querySelector('.h-bubble').hidden"))
    p.keyboard.press('Escape')
    check('Escape again hides the toolbar and keeps the selection', wait_true(p, "document.querySelector('.h-bubble').hidden") and p.evaluate(sel) == 14)
    p.keyboard.press('Alt+F10')
    check('Alt+F10 brings it back', wait_true(p, f"!document.querySelector('.h-bubble').hidden && {active} === {labels[0]!r}"))
    p.keyboard.press('Escape')

    # The link field: refuses unsafe links, and survives the note changing under it
    p.keyboard.press('Control+k')
    wait_true(p, "document.activeElement?.classList.contains('h-bubble-input')")
    p.keyboard.type('javascript:alert(1)')
    p.keyboard.press('Enter')
    check('an unsafe link is refused with a reason', wait_true(p, "document.querySelector('.h-bubble-note:not([hidden])')?.innerText.includes(\"isn't allowed\")") and p.evaluate("document.activeElement?.classList.contains('h-bubble-input')") and p.evaluate(sel) == 14)
    if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-link-refused.png')
    p.keyboard.press('Control+a')
    p.keyboard.type('v1.2')
    p.evaluate("(() => { const v = __hatch.editor.view; v.dispatch(v.state.tr.insertText('Typed by someone else. ', 1)) })()")
    p.wait_for_timeout(200)
    check('the link field stays open when the note changes elsewhere', p.evaluate("document.activeElement?.classList.contains('h-bubble-input') && document.activeElement.value === 'v1.2' && !document.querySelector('.h-bubble').hidden"), p.evaluate("[document.activeElement?.className, document.querySelector('.h-bubble-input')?.value]"))
    p.keyboard.press('Enter')
    p.wait_for_timeout(900)
    text = read(p, 'Books/Dune.md')
    check('"v1.2" links to a note, not a website', '[[v1.2|Keys work here]]' in text and 'javascript' not in text, text[-200:])

    # A link that isn't a web page shows as text, with Open switched off
    p.evaluate("__hatch.state.vault.write('Links.md', '# Links\\n\\nSee [the plan](notes/plan.md) and [the site](https://example.com/a).\\n').then(() => __hatch.open('Links.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('the plan')")
    caret_in = lambda word: p.evaluate("((word) => { const v = __hatch.editor.view; let at = -1; v.state.doc.descendants((n, pos) => { if (at < 0 && n.isText && n.text.includes(word)) at = pos + n.text.indexOf(word) + Math.min(2, word.length) }); const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.near(v.state.doc.resolve(at)))); v.focus() })(%s)" % json.dumps(word))
    caret_in('the plan')
    check('a file link is shown as text and cannot be opened', wait_true(p, "!!document.querySelector('.h-bubble span.h-bubble-href') && !document.querySelector('.h-bubble a') && document.querySelector('.h-bubble [aria-label=\"Open link\"]').disabled"), p.evaluate("document.querySelector('.h-bubble').innerHTML")[:300])
    caret_in('the site')
    check('a web link can be opened', wait_true(p, "document.querySelector('.h-bubble a.h-bubble-href')?.href === 'https://example.com/a' && !document.querySelector('.h-bubble [aria-label=\"Open link\"]').disabled"))

    # Tables from the keyboard: one menu for the caret's column and row
    TABLE = '# Table\n\n| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n\nAfter.\n'
    p.evaluate(f"__hatch.state.vault.write('Table.md', {json.dumps(TABLE)}).then(() => __hatch.open('Table.md'))")
    p.wait_for_selector('.h-editor table')
    cell = "(() => { const f = __hatch.editor.view.state.selection.$from; return f.parent.textContent })()"
    item = "document.activeElement?.getAttribute('role') === 'menuitem' ? document.activeElement.innerText.trim() : null"
    rows = "[...document.querySelectorAll('.h-editor tr')].map(r => [...r.children].map(c => c.innerText.trim()).join(''))"
    def menu_to(label):
        for _ in range(20):
            if p.evaluate(item) == label: return True
            p.keyboard.press('ArrowDown')
        return False
    caret_in('5')
    check('the grips say they open a menu', p.evaluate("[...document.querySelectorAll('.h-tt-grip')].every(g => g.getAttribute('aria-haspopup') === 'menu' && g.getAttribute('aria-expanded') === 'false')"))
    p.keyboard.press('Control+Alt+t')
    check('the table shortcut opens a menu on its first item', wait_true(p, f"{item} === 'Insert column left'") and p.evaluate("document.querySelector('.h-tt-menu').getAttribute('aria-label')") == 'Table options', p.evaluate(item))
    if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-table-menu.png')
    p.keyboard.press('ArrowDown')
    check('arrow keys move through it', p.evaluate(item) == 'Insert column right')
    p.keyboard.press('End')
    check('End goes to the last item', p.evaluate(item) == 'Delete table')
    p.keyboard.press('ArrowDown'); 
    check('and it wraps', p.evaluate(item) == 'Insert column left')
    p.keyboard.press('Escape')
    check('Escape closes it and goes back to the same cell', wait_true(p, "document.querySelector('.h-tt-menu').hidden && __hatch.editor.view.hasFocus()") and p.evaluate(cell) == '5', p.evaluate(cell))
    p.keyboard.press('Control+Alt+t')
    wait_true(p, f"{item} === 'Insert column left'")
    check('the menu has row items too', menu_to('Move row up'))
    p.keyboard.press('Enter')
    check('Enter runs an item', wait_true(p, f"JSON.stringify({rows}) === JSON.stringify(['ABC', '456', '123'])") and p.evaluate("__hatch.editor.view.hasFocus()") and p.evaluate(cell) == '5', p.evaluate(rows))
    # An item acts on where the cell is now, even after the note changed above it
    p.keyboard.press('Control+Alt+t')
    wait_true(p, f"{item} === 'Insert column left'")
    p.evaluate("(() => { const v = __hatch.editor.view; v.dispatch(v.state.tr.insertText('A much longer title, typed by someone else. ', 1)) })()")
    menu_to('Move column right')
    p.keyboard.press(' ')
    check('an item still hits the right cell after an edit elsewhere', wait_true(p, f"JSON.stringify({rows}) === JSON.stringify(['ACB', '465', '132'])"), p.evaluate(rows))
    p.evaluate("__hatch.openPalette('>Table: align column right')")
    p.wait_for_selector('dialog.h-palette[open] [role=option]')
    check('table commands are in the command list inside a table', p.locator('dialog.h-palette[open] [role=option]', has_text='Table: align column right').count() == 1)
    p.keyboard.press('Enter')
    p.wait_for_timeout(900)
    text = read(p, 'Table.md')
    check('and they act on the caret\'s column', '---:' in text and text.count('---:') == 1, text)
    to_end(p)
    p.evaluate("__hatch.openPalette('>Table: ')")
    p.wait_for_timeout(300)
    check('and gone outside one', p.locator('dialog.h-palette[open] [role=option]', has_text='Table: align column right').count() == 0)
    p.keyboard.press('Escape')

    # Table grips: the column they're about is tinted, and the menu sorts and duplicates
    SORT = '# Sorting\n\n| Item | Cost |\n| --- | --- |\n| Shell | $45k |\n| land | $60k |\n| Solar | $100k |\n'
    p.evaluate(f"__hatch.state.vault.write('Sorting.md', {json.dumps(SORT)}).then(() => __hatch.open('Sorting.md'))")
    p.wait_for_selector('.h-editor table')
    # Below a table at the end of a note, the gap caret is the only caret: the text one hides instead of blinking beside it
    p.locator('.h-editor tr:last-child td:last-child').click(); p.keyboard.press('End'); p.keyboard.press('ArrowDown'); p.wait_for_timeout(100)
    carets = "[!!document.querySelector('.h-editor .ProseMirror-gapcursor'), getComputedStyle(document.querySelector('.h-editor')).caretColor]"
    check('below a table only the gap caret shows', p.evaluate(f"JSON.stringify({carets})") == '[true,"rgba(0, 0, 0, 0)"]', p.evaluate(carets))
    p.locator('.h-editor h1').click()
    p.hover('.h-editor td >> nth=1')
    slim = "[...document.querySelectorAll('.h-tt-grip')].map(b => { const r = b.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(b).opacity, getComputedStyle(b.querySelector('svg')).opacity] })"
    check('hovering a cell shows its grips as slim empty pills', wait_true(p, f"JSON.stringify({slim}) === JSON.stringify([[22, 8, '1', '0'], [8, 22, '1', '0']])"), p.evaluate(slim))
    seat = "(() => { const t = document.querySelector('.h-editor table').getBoundingClientRect(), c = document.querySelector('.h-tt-col').getBoundingClientRect(), r = document.querySelector('.h-tt-row').getBoundingClientRect(); return [Math.abs(c.top + c.height / 2 - (t.top + 0.5)) < 0.6, Math.abs(r.left + r.width / 2 - (t.left + 0.5)) < 0.6] })()"
    check('the grips sit centered on the table\'s top and left borders', p.evaluate(f"JSON.stringify({seat})") == '[true,true]', p.evaluate(seat))
    check('and its add bars with their +', p.evaluate("[...document.querySelectorAll('.h-tt-add')].every(b => getComputedStyle(b).opacity === '1' && getComputedStyle(b.querySelector('svg')).opacity === '1')"))
    p.hover('.h-tt-col')
    grown = "(() => { const b = document.querySelector('.h-tt-col'), r = b.getBoundingClientRect(); return [r.width, r.height, getComputedStyle(b.querySelector('svg')).opacity] })()"
    check('a grip grows and shows its icon once the pointer is on it', wait_true(p, f"JSON.stringify({grown}) === JSON.stringify([24, 18, '1'])"), p.evaluate(grown))
    # The pointer crosses the gap from the last column to the add bar past the editor's edge, and the bar stays to be clicked
    td = p.locator('.h-editor td >> nth=1').bounding_box()
    add = p.locator('.h-tt-add-col').bounding_box()
    p.mouse.move(td['x'] + td['width'] / 2, td['y'] + 5)
    p.mouse.move(add['x'] + add['width'] / 2, td['y'] + 5, steps=12)
    check('the add column bar stays while the pointer travels to it', p.evaluate("document.querySelector('.h-table-tools').classList.contains('on')"))
    p.mouse.click(add['x'] + add['width'] / 2, td['y'] + 5)
    check('and adds a column when clicked', wait_true(p, "document.querySelector('.h-editor tr').children.length === 3"))
    p.keyboard.press('Control+z')
    wait_true(p, "document.querySelector('.h-editor tr').children.length === 2")
    # Column widths: drag the border between two columns, and the dashes under the header keep it
    first = p.locator('.h-editor td >> nth=0').bounding_box()
    y = first['y'] + first['height'] / 2
    p.mouse.move(first['x'] + 20, y)
    p.mouse.move(first['x'] + first['width'] - 2, y, steps=4)
    check('a column border shows a resize bar near the pointer', wait_true(p, "!document.querySelector('.h-tt-resize').hidden"))
    bar = p.locator('.h-tt-resize').bounding_box()
    widths = "[...document.querySelectorAll('.h-editor tr:first-child > *')].map(c => Math.round(c.getBoundingClientRect().width))"
    before = p.evaluate(widths)
    p.mouse.move(bar['x'] + bar['width'] / 2, y)
    p.mouse.down()
    p.mouse.move(bar['x'] + bar['width'] / 2 + 80, y, steps=8)
    p.mouse.up()
    after = p.evaluate(widths)
    check('dragging it trades width between the two columns', after[0] - before[0] >= 70 and abs(sum(after) - sum(before)) <= 2, [before, after])
    dash_row = "__hatch.state.vault.read('Sorting.md').then(t => t.split('\\n')[3])"
    check('and the Markdown keeps the widths as dashes', wait_true(p, f"{dash_row}.then(d => /^\\| -{{4,}} \\| -{{3,}} \\|$/.test(d) && d !== '| --- | --- |')"), p.evaluate(dash_row))
    p.evaluate("__hatch.open('Sorting.md')")
    p.wait_for_selector('.h-editor table')
    check('opening the note again keeps them', wait_true(p, f"JSON.stringify({widths}) === JSON.stringify({json.dumps(after)})"), [after, p.evaluate(widths)])
    p.hover('.h-editor td >> nth=1')
    p.click('.h-tt-col')
    p.click('.h-tt-menu [role=menuitem] >> text=Even widths')
    check('Even widths in the column menu shares the width again', wait_true(p, f"{dash_row}.then(d => d === '| --- | --- |')"), p.evaluate(dash_row))
    p.hover('.h-editor td >> nth=1')
    p.click('.h-tt-col')
    p.click('.h-tt-menu [role=menuitem] >> text=Wider')
    check('and Wider makes a column wider from the keyboard or a phone', wait_true(p, f"{dash_row}.then(d => d !== '| --- | --- |')"), p.evaluate(dash_row))
    p.keyboard.press('Control+z')
    wait_true(p, f"{dash_row}.then(d => d === '| --- | --- |')")
    p.hover('.h-editor td >> nth=1')
    p.hover('.h-tt-col')
    check('the tint rounds the corners the table rounds', p.evaluate("(() => { const m = getComputedStyle(document.querySelector('.h-tt-mark')); return [m.borderTopLeftRadius, m.borderTopRightRadius, m.borderBottomRightRadius] })()") == ['0px', '8px', '8px'], p.evaluate("getComputedStyle(document.querySelector('.h-tt-mark')).borderRadius"))
    mark = "(() => { const m = document.querySelector('.h-tt-mark'), c = document.querySelectorAll('.h-editor td')[1].getBoundingClientRect(); if (!m || m.hidden) return null; const r = m.getBoundingClientRect(); return [Math.round(r.left - c.left), Math.round(r.width - c.width)] })()"
    check('hovering a column grip tints its column', wait_true(p, f"JSON.stringify({mark}) === '[0,0]'"), p.evaluate(mark))
    p.click('.h-tt-col')
    p.wait_for_selector('.h-tt-menu:not([hidden])')
    check('the tint stays while its menu is open', p.evaluate(mark) == [0, 0], p.evaluate(mark))
    p.keyboard.press('Escape')
    p.hover('.h-editor th >> nth=1')
    p.hover('.h-tt-row')
    row_mark = "(() => { const m = document.querySelector('.h-tt-mark'), t = document.querySelector('.h-editor table').getBoundingClientRect(); if (!m || m.hidden) return null; const r = m.getBoundingClientRect(); return [Math.round(r.left - t.left), Math.round(r.right - t.right), getComputedStyle(m).borderTopLeftRadius, getComputedStyle(m).borderTopRightRadius] })()"
    check('a header row tint lines up with the table and rounds its top corners', wait_true(p, f"JSON.stringify({row_mark}) === JSON.stringify([0, 0, '8px', '8px'])"), p.evaluate(row_mark))
    p.hover('.h-editor td >> nth=1')
    p.click('.h-tt-col')
    p.wait_for_selector('.h-tt-menu:not([hidden])')
    p.click('.h-tt-menu [role=menuitem] >> text=Sort Z to A')
    check('a column sorts, numbers as numbers', wait_true(p, f"JSON.stringify({rows}) === JSON.stringify(['ItemCost', 'Solar$100k', 'land$60k', 'Shell$45k'])"), p.evaluate(rows))
    check('and the tint goes with the menu', p.evaluate("document.querySelector('.h-tt-mark').hidden"))
    p.hover('.h-editor td >> nth=2')
    p.click('.h-tt-row')
    p.click('.h-tt-menu [role=menuitem] >> text=Duplicate')
    check('a row duplicates below itself', wait_true(p, f"JSON.stringify({rows}) === JSON.stringify(['ItemCost', 'Solar$100k', 'land$60k', 'land$60k', 'Shell$45k'])"), p.evaluate(rows))
    p.keyboard.press('Control+z')
    check('and it undoes in one step', wait_true(p, f"{rows}.length === 4"), p.evaluate(rows))
    if SHOTS:
        p.hover('.h-editor td >> nth=1'); p.click('.h-tt-col'); p.wait_for_timeout(150)
        p.screenshot(path=f'{SHOTS}/blocks-table-column-menu.png')
        p.keyboard.press('Escape')

    # Pinned columns: Pin column in a column's menu keeps it and the ones before it in view while the table scrolls
    WIDE = '# Wide\n\n| Name | Q1 | Q2 | Q3 | Q4 | Q5 | Q6 | Q7 | Q8 | Q9 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| Alpha | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |\n'
    p.evaluate(f"__hatch.state.vault.write('Wide.md', {json.dumps(WIDE)}).then(() => __hatch.open('Wide.md'))")
    p.wait_for_selector('.h-editor table')
    p.wait_for_timeout(200)
    def col_menu(n):
        p.hover(f'.h-editor tr:nth-child(2) > td >> nth={n}')
        p.click('.h-tt-col')
        p.wait_for_selector('.h-tt-menu:not([hidden])')
        return p.evaluate("[...document.querySelectorAll('.h-tt-menu [role=menuitem]')].map(i => i.textContent)")
    check('the first column is pinned, and its menu offers Unpin', 'Unpin column' in col_menu(0))
    p.keyboard.press('Escape')
    check('the next column offers Pin column', 'Pin column' in col_menu(1))
    p.keyboard.press('Escape')
    check('a later one pins every column up to it', 'Pin columns up to here' in col_menu(2))
    p.click('.h-tt-menu [role=menuitem] >> text=Pin columns up to here')
    p.wait_for_timeout(150)
    stuck = "(() => { const w = document.querySelector('.h-editor .h-table-wrap'); w.scrollLeft = 400; return [...document.querySelectorAll('.h-editor tr:nth-child(2) > *')].slice(0, 4).map(c => Math.round(c.getBoundingClientRect().left - w.getBoundingClientRect().left)) })()"
    pos = p.evaluate(stuck)
    check('scrolled sideways, the pinned columns stay put side by side', pos[0] <= 1 and pos[1] > pos[0] and pos[2] > pos[1] and pos[3] < pos[2], pos)
    check('with a firmer line where they end', wait_true(p, "(() => { const e = document.querySelector('.h-editor tr:nth-child(2) > .h-pin-edge'); return document.querySelector('.h-table-wrap').classList.contains('h-table-scrolled') && e.cellIndex === 2 && getComputedStyle(e).borderRightColor !== getComputedStyle(e.previousElementSibling).borderRightColor })()"), p.evaluate("[...document.querySelectorAll('.h-editor tr:nth-child(2) > *')].slice(0, 4).map(c => c.className + ' ' + getComputedStyle(c).borderRightColor)"))
    check('pinning leaves the Markdown as it was', read(p, 'Wide.md') == WIDE)
    p.evaluate("__hatch.open('Sorting.md')"); p.wait_for_selector('.h-editor table')
    p.evaluate("__hatch.open('Wide.md')"); p.wait_for_selector('.h-editor table')
    check('opening the note again keeps the pins', wait_true(p, "document.querySelectorAll('.h-editor tr:nth-child(2) > .h-pin').length === 3"))
    if SHOTS:
        p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollLeft = 300")
        col_menu(2); p.wait_for_timeout(150)
        p.screenshot(path=f'{SHOTS}/blocks-table-pinned.png')
        p.keyboard.press('Escape')
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollLeft = 0")
    col_menu(0)
    p.click('.h-tt-menu [role=menuitem] >> text=Unpin column')
    check('Unpin on the first column unpins them all', wait_true(p, "!document.querySelector('.h-editor .h-pin') && getComputedStyle(document.querySelector('.h-editor td')).position !== 'sticky'"))
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollLeft = 9999")
    last = col_menu(9)
    check('and the last column is never offered', 'Pin column' not in last and 'Pin columns up to here' not in last, last)
    p.keyboard.press('Escape')
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollLeft = 0")
    col_menu(0); p.click('.h-tt-menu [role=menuitem] >> text=Pin column')
    check('Pin column on the first brings back the default', wait_true(p, "document.querySelectorAll('.h-editor tr:nth-child(2) > .h-pin').length === 1"))

    # Blocks keep their distance: a table's add bar never touches the block under it
    GAP = '# Gaps\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```ts\nconst a = 1\n```\n\nText.\n'
    p.evaluate(f"__hatch.state.vault.write('Gaps.md', {json.dumps(GAP)}).then(() => __hatch.open('Gaps.md'))")
    p.wait_for_selector('.h-editor pre')
    p.hover('.h-editor td >> nth=0')
    p.hover('.h-tt-add-row')
    clear = "(() => { const a = document.querySelector('.h-tt-add-row').getBoundingClientRect(), c = document.querySelector('.h-editor pre').getBoundingClientRect(), t = document.querySelector('.h-editor table').getBoundingClientRect(); return [Math.round(c.top - a.bottom), Math.round(a.left - t.left), Math.round(a.right - t.right)] })()"
    gaps = p.evaluate(clear)
    check('the add bar clears the next block and lines up with the table', gaps[0] >= 8 and gaps[1:] == [0, 0], gaps)
    check('boxes sit 1.5 lines from text', p.evaluate("Math.round(document.querySelector('.h-editor pre + p').getBoundingClientRect().top - document.querySelector('.h-editor pre').getBoundingClientRect().bottom)") == 24)

    # Block handles line up with every kind of block: centered on its first line (a task on its
    # checkbox), with a gap before the content so the grip's hover never touches it
    ALIGN = '# Align\n\n## Head\n\nText.\n\n- [x] Task\n\nBetween.\n\n- Bullet\n\n1. Number\n\n> Quote\n'
    p.evaluate(f"__hatch.state.vault.write('Align.md', {json.dumps(ALIGN)}).then(() => __hatch.open('Align.md'))")
    p.wait_for_selector('.h-editor blockquote')
    fits = "(sel) => { const el = document.querySelector(sel), chk = el.querySelector(':scope > .h-check'); let mid, left; if (chk) { const c = chk.getBoundingClientRect(); mid = c.top + c.height / 2; left = c.left } else { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode()) && !t.nodeValue.trim()); const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 1); const b = r.getClientRects()[0]; mid = b.top + b.height / 2; left = el.getBoundingClientRect().left } const g = document.querySelector('.h-bh-grip').getBoundingClientRect(), a = document.querySelector('.h-bh-add').getBoundingClientRect(); return [Math.abs(g.top + g.height / 2 - mid), Math.abs(a.top + a.height / 2 - mid), left - g.right, g.left - a.right] }"
    for name, sel in [('heading', '.h-editor h2'), ('paragraph', '.h-editor p'), ('task list', '.h-editor ul:has(> li.task)'), ('bulleted list', '.h-editor ul:not(:has(li.task))'), ('numbered list', '.h-editor ol'), ('quote', '.h-editor blockquote')]:
        r = p.locator(sel).first.bounding_box()
        p.mouse.move(r['x'] + 30, r['y'] + 4)
        p.wait_for_timeout(120)
        m = p.evaluate(fits, sel)
        check(f'a {name}\'s handles sit centered on its first line, clear of its content', m[0] <= 0.5 and m[1] <= 0.5 and m[2] >= 4 and m[3] >= 0, m)

    # Block handles: hover a block for its grip, drag it to move the block, click it for a menu
    BH = '# Blocks\n\nFirst.\n\n## Head\n\nSecond.\n\n- one\n- two\n- three\n\nLast.\n'
    p.evaluate(f"__hatch.state.vault.write('Blocks.md', {json.dumps(BH)}).then(() => __hatch.open('Blocks.md'))")
    p.wait_for_selector('.h-editor h2')
    bh_read = "__hatch.state.vault.read('Blocks.md')"
    def hover_block(text):
        r = p.locator('.h-editor :is(p, li, h2)', has_text=text).first.bounding_box()
        p.mouse.move(r['x'] + 20, r['y'] + 8)
        p.wait_for_timeout(120)
        return r
    r = hover_block('Second.')
    grip = p.locator('.h-bh-grip').bounding_box()
    check('hovering a block shows its grip in the margin, beside its first line', p.evaluate("document.querySelector('.h-block-handles').classList.contains('on')") and grip['x'] + grip['width'] <= r['x'] and abs(grip['y'] + grip['height'] / 2 - (r['y'] + 12)) < 6, [grip, r])
    last = p.locator('.h-editor p', has_text='Last.').bounding_box()
    p.mouse.move(grip['x'] + 12, grip['y'] + 12); p.mouse.down()
    p.mouse.move(grip['x'] + 14, last['y'] + last['height'] + 4, steps=10)
    check('dragging shows where the block will land', p.evaluate("!document.querySelector('.h-bh-drop').hidden"))
    p.mouse.up()
    check('and dropping moves it, as Markdown', wait_true(p, f"{bh_read}.then(t => t === '# Blocks\\n\\nFirst.\\n\\n## Head\\n\\n- one\\n- two\\n- three\\n\\nLast.\\n\\nSecond.\\n')"), p.evaluate(bh_read))
    p.keyboard.press('Control+z')
    check('in one undoable step', wait_true(p, f"{bh_read}.then(t => t === {json.dumps(BH)})"), p.evaluate(bh_read))
    # A list has one handle, for the whole list: hovering any item (here the third) shows it on the
    # list's first line, and it stays put while the pointer reaches for it (no jump, no shift)
    r = hover_block('three')
    first = p.locator('.h-editor li', has_text='one').bounding_box()
    grip = p.locator('.h-bh-grip').bounding_box()
    check('hovering a list item shows the one handle for its list, on the first line', abs(grip['y'] + grip['height'] / 2 - (first['y'] + 12)) < 6, [grip, first])
    seen = set()
    for i in range(13):
        p.mouse.move(r['x'] + 20 + (grip['x'] + 6 - r['x'] - 20) * i / 12, r['y'] + 8 + (grip['y'] + 12 - r['y'] - 8) * i / 12)
        at = p.locator('.h-bh-grip').bounding_box()
        seen.add((round(at['x']), round(at['y'])) if p.evaluate("document.querySelector('.h-block-handles').classList.contains('on')") else None)
    check('moving from an item to the grip keeps the grip where it was', seen == {(round(grip['x']), round(grip['y']))}, seen)
    head = p.locator('.h-editor h2').bounding_box()
    p.mouse.move(grip['x'] + 12, grip['y'] + 12); p.mouse.down()
    p.mouse.move(grip['x'] + 14, head['y'] - 1, steps=10); p.mouse.up()
    check('and dragging it moves the whole list', wait_true(p, f"{bh_read}.then(t => t.includes('First.\\n\\n- one\\n- two\\n- three\\n\\n## Head'))"), p.evaluate(bh_read))
    p.keyboard.press('Control+z')
    hover_block('Head')
    p.click('.h-bh-grip')
    check('clicking the grip opens the block menu, focused, with the block marked', wait_true(p, "!document.querySelector('.h-bh-menu').hidden && document.querySelector('.h-bh-menu').contains(document.activeElement) && !!document.querySelector('.h-editor h2.h-block-picked')"))
    p.click('.h-bh-menu [role=menuitem] >> text=Heading 3')
    check('and Turn into changes the block', wait_true(p, f"{bh_read}.then(t => t.includes('### Head'))"), p.evaluate(bh_read))
    p.keyboard.press('Control+z')
    caret_in('Second.')
    p.keyboard.press('Control+Alt+ArrowUp')
    check('Mod-Alt-Up moves the caret block up', wait_true(p, f"{bh_read}.then(t => t.includes('First.\\n\\nSecond.\\n\\n## Head'))"), p.evaluate(bh_read))
    p.keyboard.press('Control+z')
    hover_block('First.')
    p.click('.h-bh-add')
    check('the + adds a line under the block and opens the / menu there', wait_true(p, "!!document.querySelector('.h-slash:not([hidden])')"))
    check('the / menu lists blocks under group headings', p.evaluate("[...document.querySelectorAll('.h-slash:not([hidden]) .h-slash-group')].map(g => g.textContent).slice(0, 3).join(',')") == 'Basics,Lists,Blocks')
    p.keyboard.type('hd2')
    check('and finds a block by letters in order', wait_true(p, "document.querySelector('.h-slash:not([hidden]) [aria-selected=true] .h-slash-title')?.textContent === 'Heading 2'"))
    card = "(() => { const c = document.querySelector('.h-slash-preview:not([hidden])'), m = document.querySelector('.h-slash:not([hidden])'); if (!c || !m) return null; const a = c.getBoundingClientRect(), b = m.getBoundingClientRect(); return [c.querySelector('h2')?.textContent, c.querySelector('.h-slash-about')?.textContent, Math.round(a.left - b.right)] })()"
    check('a card beside the menu shows an example of the highlighted block and what it makes', wait_true(p, f"JSON.stringify({card}) === JSON.stringify(['Section heading', 'A medium heading, for sections.', 6])"), p.evaluate(card))
    p.keyboard.press('Backspace')
    check('and follows the highlight', wait_true(p, "document.querySelector('.h-slash-preview:not([hidden]) .h-slash-about')?.textContent === 'A big heading, for the main parts of a note.'"), p.evaluate("document.querySelector('.h-slash-preview .h-slash-about')?.textContent"))
    p.keyboard.press('Escape')
    p.keyboard.press('Control+z'); p.keyboard.press('Control+z')
    hover_block('two')
    p.click('.h-bh-add')
    check('the + on a list adds a line under the whole list, with the / menu', wait_true(p, f"{bh_read}.then(t => t.includes('- three\\n\\n/'))") and p.evaluate("!!document.querySelector('.h-slash:not([hidden])')"), p.evaluate(bh_read))
    p.keyboard.press('Escape')
    p.keyboard.press('Control+z'); p.keyboard.press('Control+z')

    # Synced blocks: the grip menu copies an embed of the block, which shows it live in another note
    p.evaluate("navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve() }")
    hover_block('First.')
    p.click('.h-bh-grip')
    p.click('.h-bh-menu [role=menuitem] >> text=Copy synced block')
    check('Copy synced block copies an embed of the block', wait_true(p, "/^!\\[\\[Blocks#\\^[a-z0-9]{6}\\]\\]$/.test(window.__copied ?? '')"), p.evaluate("window.__copied"))
    copied = p.evaluate("window.__copied")
    block_id = copied.split('^')[1][:-2]
    check('and gives the block an id the way Obsidian writes it', wait_true(p, f"{bh_read}.then(t => t.includes('First. ^{block_id}'))"), p.evaluate(bh_read))
    check('the id is drawn quietly', p.evaluate("document.querySelector('.h-editor .h-block-id')?.textContent") == f'^{block_id}')
    p.evaluate(f"__hatch.state.vault.write('Synced.md', '# Synced\\n\\n{copied}\\n').then(() => __hatch.open('Synced.md'))")
    emb = "(document.querySelector('.h-editor .h-embed-host')?.innerText ?? '')"
    check('pasted in another note, it shows the block without its id', wait_true(p, f"{emb}.includes('First.') && !{emb}.includes('^')"), p.evaluate(emb))
    p.evaluate(f"__hatch.state.vault.write('Blocks.md', {json.dumps(BH.replace('First.', 'First, changed.'))}.replace('First, changed.', 'First, changed. ^{block_id}'))")
    check('and follows changes to it', wait_true(p, f"{emb}.includes('First, changed.')"), p.evaluate(emb))
    p.evaluate(f"__hatch.state.vault.write('Blocks.md', {json.dumps(BH)}).then(() => __hatch.open('Links.md'))")

    # Typing [[ offers notes to link to: search, headings after #, and a new note
    p.evaluate("__hatch.state.vault.write('Cabin plans.md', '# Cabin plans\\n\\n## Budget\\n\\n## Builders\\n').then(() => __hatch.state.vault.write('Links.md', '# Links\\n\\nStart.\\n')).then(() => __hatch.open('Links.md'))")
    p.wait_for_selector('.h-editor p:has-text("Start.")')
    caret_in('Start.')
    p.keyboard.press('End')
    p.keyboard.type(' [[')
    lk = ".h-link-suggest:not([hidden])"
    check('typing [[ opens a list of notes', wait_true(p, f"document.querySelectorAll('{lk} [role=option]').length >= 2"))
    p.keyboard.type('cabin pl')
    check('typing searches it', wait_true(p, f"document.querySelector('{lk} [aria-selected=true] .h-slash-title')?.textContent === 'Cabin plans'"), p.evaluate(f"document.querySelector('{lk}')?.innerText"))
    p.keyboard.press('Enter')
    links_read = "__hatch.state.vault.read('Links.md')"
    check('Enter writes the link', wait_true(p, f"{links_read}.then(t => t.includes('Start. [[Cabin plans]]'))") and p.evaluate(f"!document.querySelector('{lk}')"), p.evaluate(links_read))
    p.keyboard.type(' [[Cabin plans#bu')
    check('after # it lists that note\'s headings', wait_true(p, f"[...document.querySelectorAll('{lk} .h-slash-title')].map(e => e.textContent).join(',') === 'Budget,Builders'"), p.evaluate(f"document.querySelector('{lk}')?.innerText"))
    p.keyboard.press('ArrowDown'); p.keyboard.press('Enter')
    check('and links to the heading', wait_true(p, f"{links_read}.then(t => t.includes('[[Cabin plans#Builders]]'))"), p.evaluate(links_read))
    p.keyboard.type(' [[Porch swing')
    check('a name no note has offers a new note', wait_true(p, f"[...document.querySelectorAll('{lk} .h-slash-title')].at(-1)?.textContent === 'New note \"Porch swing\"'"), p.evaluate(f"document.querySelector('{lk}')?.innerText"))
    p.keyboard.press('ArrowUp'); p.keyboard.press('Enter')
    check('picking it links it and makes the note', wait_true(p, f"{links_read}.then(t => t.includes('[[Porch swing]]'))") and wait_true(p, "!!__hatch.state.vault.get('Porch swing.md')"), p.evaluate(links_read))
    p.keyboard.type(' [[cab')
    p.keyboard.press('Escape')
    check('Escape closes it and leaves the text', wait_true(p, f"!document.querySelector('{lk}')") and wait_true(p, "document.querySelector('.h-editor p:last-child').textContent.endsWith('[[cab')"), p.evaluate("document.querySelector('.h-editor p:last-child').textContent"))

    # @ mentions: the same list, dates first. A note is a link, a date is text
    p.keyboard.press('Enter')
    p.keyboard.type('Ask @')
    check('@ opens the list with dates first', wait_true(p, f"document.querySelector('{lk} .h-slash-title')?.textContent === 'Today'"), p.evaluate(f"document.querySelector('{lk}')?.innerText"))
    p.keyboard.type('cabin pl')
    p.keyboard.press('Enter')
    p.keyboard.type('by @tomorrow')
    p.keyboard.press('Enter')
    check('a mentioned note is a link and a date is the date', wait_true(p, f"{links_read}.then(t => /Ask \\[\\[Cabin plans\\]\\] by \\d{{4}}-\\d{{2}}-\\d{{2}}/.test(t))"), p.evaluate(links_read))
    p.keyboard.type(' mail me@home.test')
    check('an @ inside an address opens nothing', p.evaluate(f"!document.querySelector('{lk}')"))

    # Folding: a chevron beside each heading hides its section, never the file
    FOLD = '# Folds\n\nIntro.\n\n## One\n\nFirst body.\n\n### One a\n\nNested body.\n\n## Two\n\nSecond body.\n'
    p.evaluate(f"__hatch.state.vault.write('Folds.md', {json.dumps(FOLD)}).then(() => __hatch.open('Folds.md'))")
    p.wait_for_selector('.h-editor h3')
    shown = "[...document.querySelectorAll('.h-editor > *')].filter(e => e.offsetParent !== null).map(e => e.innerText.trim()).join('|')"
    check('each section heading has a fold button, the title has none', p.locator('.h-fold-toggle').count() == 3 and p.locator('.h-editor > h1 .h-fold-toggle').count() == 0)
    check('it is hidden until the heading is hovered', p.evaluate("getComputedStyle(document.querySelector('.h-fold-toggle')).opacity") == '0')
    p.hover('.h-editor h2 >> nth=0')
    check('and shows on hover', wait_true(p, "getComputedStyle(document.querySelector('.h-fold-toggle')).opacity === '1'"))
    p.click('.h-editor h2 >> nth=0 >> .h-fold-toggle')
    check('folding hides the section up to the next heading of its level', wait_true(p, f"{shown} === 'Folds|Intro.|One|Two|Second body.'"), p.evaluate(shown))
    check('the button says it unfolds now', p.evaluate("document.querySelector('.h-editor h2 .h-fold-toggle').getAttribute('aria-label')") == 'Unfold section')
    p.mouse.move(5, 5)
    check('and stays in view while folded', wait_true(p, "getComputedStyle(document.querySelector('.h-editor h2 .h-fold-toggle')).opacity === '1'"))
    p.wait_for_timeout(900)
    check('folding never changes the file', read(p, 'Folds.md') == FOLD, read(p, 'Folds.md'))
    p.click('.h-editor h2 >> nth=0 >> .h-fold-toggle')
    check('unfolding shows it again', wait_true(p, f"{shown} === 'Folds|Intro.|One|First body.|One a|Nested body.|Two|Second body.'"), p.evaluate(shown))
    caret_in('Nested body.')
    p.keyboard.press('Control+Alt+BracketLeft')
    check('the shortcut folds the caret section and keeps the caret on its heading', wait_true(p, f"{shown} === 'Folds|Intro.|One|First body.|One a|Two|Second body.'") and p.evaluate(cell) == 'One a', [p.evaluate(shown), p.evaluate(cell)])
    p.keyboard.press('Control+Alt+BracketRight')
    check('and the other one unfolds it', wait_true(p, f"{shown}.includes('Nested body.')"), p.evaluate(shown))
    p.evaluate("__hatch.openPalette('>Fold all sections')")
    p.wait_for_selector('dialog.h-palette[open] [role=option]')
    p.keyboard.press('Enter')
    check('everything folds from the command list', wait_true(p, f"{shown} === 'Folds|Intro.|One|Two'"), p.evaluate(shown))
    hover_block('Intro.')
    grip = p.locator('.h-bh-grip').bounding_box()
    one, two = (p.locator('.h-editor h2', has_text=t).bounding_box() for t in ('One', 'Two'))
    p.mouse.move(grip['x'] + 12, grip['y'] + 12); p.mouse.down()
    p.mouse.move(grip['x'] + 14, two['y'] - 2, steps=10)
    line = p.evaluate("(() => { const d = document.querySelector('.h-bh-drop'); return d.hidden ? null : d.getBoundingClientRect().top })()")
    check('in a folded note, the drop line sits between the visible blocks', line is not None and one['y'] + one['height'] - 4 <= line <= two['y'] + 4, [line, one, two])
    p.mouse.up()
    check('dropping there puts it at the end of the folded section and opens it, so it never lands out of sight', wait_true(p, f"__hatch.state.vault.read('Folds.md').then(t => t.includes('Nested body.\\n\\nIntro.\\n\\n## Two'))") and wait_true(p, f"{shown}.includes('Intro.')"), [read(p, 'Folds.md'), p.evaluate(shown)])
    p.keyboard.press('Control+z')
    check('and undo puts it back', wait_true(p, f"__hatch.state.vault.read('Folds.md').then(t => t === {json.dumps(FOLD)})"), read(p, 'Folds.md'))
    p.evaluate("__hatch.openPalette('>Fold all sections')")
    p.wait_for_selector('dialog.h-palette[open] [role=option]')
    p.keyboard.press('Enter')
    hover_block('One')
    p.click('.h-bh-grip')
    p.click('.h-bh-menu [role=menuitem] >> text=Move down')
    check('a folded heading moves with its whole section, still folded', wait_true(p, "__hatch.state.vault.read('Folds.md').then(t => t === '# Folds\\n\\nIntro.\\n\\n## Two\\n\\nSecond body.\\n\\n## One\\n\\nFirst body.\\n\\n### One a\\n\\nNested body.\\n')") and wait_true(p, f"{shown} === 'Folds|Intro.|Two|One'"), [read(p, 'Folds.md'), p.evaluate(shown)])
    p.keyboard.press('Control+z')
    p.evaluate("(() => { const v = __hatch.editor.view; let at = -1; v.state.doc.descendants((n, pos) => { if (at < 0 && n.isText && n.text === 'Second body.') at = pos }); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(at)))) })()")
    check('moving the caret into hidden text shows it', wait_true(p, f"{shown}.includes('Second body.')"), p.evaluate(shown))

    # Copy buttons on code survive a reload that replaces the text in one step
    CODE = '# Code\n\n```ts\nconst a = 1\n```\n\nBetween.\n\n```js\nlet b = 2\n```\n'
    p.evaluate(f"__hatch.state.vault.write('Code.md', {json.dumps(CODE)}).then(() => __hatch.open('Code.md'))")
    wait_true(p, "document.querySelectorAll('.h-editor .h-code-copy').length === 2")
    p.evaluate(f"__hatch.editor.setMarkdown({json.dumps(CODE.replace('Between.', 'Between, edited elsewhere.'))}, {{ keepHistory: true }})")
    check('code keeps its copy buttons after the note is reloaded in place', wait_true(p, "document.querySelectorAll('.h-editor .h-code-copy').length === 2 && document.querySelector('.h-editor').innerText.includes('edited elsewhere')"), p.evaluate("document.querySelectorAll('.h-editor .h-code-copy').length"))
    p.click('.h-editor pre >> nth=1', position={'x': 30, 'y': 20})
    p.locator('.h-editor .h-code-copy').nth(1).click()
    check('copying says so to screen readers', wait_true(p, "document.querySelectorAll('.h-editor-live').length === 1 && document.querySelector('.h-editor-live').textContent === 'Copied' && document.querySelector('.h-editor-live').getAttribute('aria-live') === 'polite'"), p.evaluate("document.querySelector('.h-editor-live')?.textContent"))

    # Leaving a component's source: Escape, the Done button, or a click anywhere else
    LEAVE = '# Leave\n\nBefore.\n\n```chart\ntype: bar\nlabels: [Mon, Tue]\nseries:\n  - title: Pages\n    data: [1, 2]\n```\n\nAfter the chart.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```form\ntitle: Centered\nfolder: Ideas\nfields:\n  - Email (email)*\n  - Keep me posted (checkbox)\nalign: center\n```\n\n```form\nfolder: Ideas\nfields:\n  - Name\nalign: full\n```\n\n' + '\n\n'.join(f'Paragraph {i}.' for i in range(40)) + '\n\n```progress\nvalue: 3\nmax: 5\n```\n'
    p.evaluate(f"__hatch.state.vault.write('Leave.md', {json.dumps(LEAVE)}).then(() => __hatch.open('Leave.md'))")
    p.wait_for_selector('.hb-chart')
    open_src = "!!document.querySelector('.h-rendered-block.editing')"
    where = "__hatch.editor.view.state.selection.$from.parent.textContent"
    p.click('.hb-chart')
    check('a component opens its source on click', wait_true(p, open_src))
    check('the source is colored as YAML', p.evaluate("document.querySelectorAll('.h-rendered-block.editing pre .tok-property').length >= 3 && document.querySelectorAll('.h-rendered-block.editing pre .tok-number').length >= 2"))
    done = p.locator('.h-rendered-block.editing .h-block-done')
    check('a Done button shows in the corner of the source, as an app button', done.is_visible() and 'h-btn' in done.get_attribute('class') and p.evaluate("(() => { const b = document.querySelector('.h-rendered-block.editing .h-block-done').getBoundingClientRect(), s = document.querySelector('.h-rendered-block.editing pre').getBoundingClientRect(); return s.right - b.right < 16 && s.bottom - b.bottom < 16 && b.top > s.top })()"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-editing-done.png')
    p.keyboard.press('Escape')
    check('Escape closes the source and puts the caret after the component', wait_true(p, '!' + open_src) and p.evaluate(where) == 'After the chart.' and p.evaluate("__hatch.editor.view.hasFocus()"), p.evaluate(where))
    p.click('.hb-chart'); wait_true(p, open_src)
    p.click('.h-rendered-block.editing .h-block-done')
    check('Done closes it the same way', wait_true(p, '!' + open_src) and p.evaluate(where) == 'After the chart.', p.evaluate(where))
    p.click('.hb-chart'); wait_true(p, open_src)
    # Low beside the chart: the block handles sit level with its first line
    spot = p.evaluate("(() => { const e = document.querySelector('.h-editor').getBoundingClientRect(), c = document.querySelector('.hb-chart').getBoundingClientRect(); return { x: e.left - 14, y: c.bottom - 20, inEditor: document.querySelector('.h-editor').contains(document.elementFromPoint(e.left - 14, c.bottom - 20)) } })()")
    p.mouse.click(spot['x'], spot['y'])
    check('a click on the empty margin beside the note closes it', not spot['inEditor'] and wait_true(p, '!' + open_src), spot)
    p.click('.hb-chart'); wait_true(p, open_src)
    p.click('.h-editor p:has-text("Before.")')
    check('so does a click on other text', wait_true(p, '!' + open_src) and p.evaluate(where) == 'Before.')
    # The last thing in the note has nothing after it: its source closes and the keyboard is let go
    p.evaluate("document.querySelector('.hb-progress').scrollIntoView({ block: 'center' })")
    p.click('.hb-progress'); wait_true(p, open_src)
    p.keyboard.press('Escape')
    check('Escape closes a component at the end of the note too', wait_true(p, '!' + open_src) and not p.evaluate("__hatch.editor.view.hasFocus()"))
    p.evaluate("__hatch.editor.view.focus()")
    check('coming back to it shows the source again, so nothing is typed blind', wait_true(p, open_src))
    p.keyboard.press('Escape')

    # Equations and diagrams have the same Done button, and close the same ways
    DRAWN = '# Drawn\n\n$$\nE = mc^2\n$$\n\nAfter the equation.\n\n```mermaid\ngraph LR\n  A["$$x^2$$"] --> B[fa:fa-car Car]\n```\n'
    p.evaluate(f"__hatch.state.vault.write('Drawn.md', {json.dumps(DRAWN)}).then(() => __hatch.open('Drawn.md'))")
    p.wait_for_selector('.h-rendered-math .katex'); p.wait_for_selector('.h-rendered-mermaid svg')
    # Mermaid ignores a font it can't read (a var(), say) and falls back to Arial without a word
    label = p.evaluate("(() => { const t = [...document.querySelectorAll('.h-rendered-mermaid svg text')].find((x) => x.textContent === 'Car'); return t && getComputedStyle(t).fontFamily })()")
    check('a diagram is lettered in the interface font, without the name of an icon it can\'t draw', label is not None and label == p.evaluate("getComputedStyle(document.body).fontFamily"), label)
    check('$$math$$ in a diagram label is typeset', '$$' not in p.evaluate("document.querySelector('.h-rendered-mermaid svg').textContent"))
    for kind, after in (('math', 'After the equation.'), ('mermaid', None)):
        shown = f"!!document.querySelector('.h-rendered-{kind}.editing')"
        p.click(f'.h-rendered-{kind} .h-rendered-out'); wait_true(p, shown)
        done = p.locator(f'.h-rendered-{kind}.editing .h-block-done')
        check(f'{kind}: a Done button shows in the corner of the source', done.is_visible() and 'h-btn' in done.get_attribute('class') and p.evaluate(f"(() => {{ const b = document.querySelector('.h-rendered-{kind}.editing .h-block-done').getBoundingClientRect(), s = document.querySelector('.h-rendered-{kind}.editing pre').getBoundingClientRect(); return s.right - b.right < 16 && s.bottom - b.bottom < 16 && b.top > s.top }})()"))
        if SHOTS: p.screenshot(path=f'{SHOTS}/blocks-done-{kind}.png')
        done.click()
        check(f'{kind}: Done closes the source', wait_true(p, '!' + shown) and (after is None or p.evaluate(where) == after), p.evaluate(where))
        p.click(f'.h-rendered-{kind} .h-rendered-out'); wait_true(p, shown)
        p.keyboard.press('Escape')
        check(f'{kind}: so does Escape', wait_true(p, '!' + shown))
    p.evaluate("__hatch.open('Leave.md')"); p.wait_for_selector('.hb-form')

    # Forms: align
    box = "(() => { const f = document.querySelectorAll('.hb-form')[%d], r = f.getBoundingClientRect(), o = f.parentElement.getBoundingClientRect(); return [Math.round(r.left - o.left), Math.round(o.right - r.right), Math.round(r.width)] })()"
    c = p.evaluate(box % 0); f = p.evaluate(box % 1)
    check('align: center puts a form in the middle', p.locator('.hb-form.hb-align-center').count() == 1 and abs(c[0] - c[1]) <= 1 and c[0] > 20, c)
    check('align: full gives it the whole width', p.locator('.hb-form.hb-align-full').count() == 1 and f[2] > c[2] + 100 and f[0] == f[1], f)
    check('align is a known key with its values suggested', not p.evaluate("[...document.querySelectorAll('.hb-diag-msg')].some(m => m.innerText.includes('align'))"))
    cb = "document.querySelector('.hb-form input[type=checkbox]')"
    check('a form checkbox is the shared checkbox, like a task box', p.evaluate(f"{cb}.classList.contains('h-checkbox') && getComputedStyle({cb}).appearance === 'none' && getComputedStyle({cb}).width === '16px'"))
    p.evaluate(f"{cb}.scrollIntoView({{ block: 'center' }})")
    p.click('.hb-form input[type=checkbox]')
    check('ticking it fills it with the accent color', wait_true(p, f"(() => {{ const probe = document.createElement('i'); probe.style.color = 'var(--h-accent)'; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove(); return {cb}.checked && getComputedStyle({cb}).backgroundColor === want }})()"))

    # An open menu holds the page still, and stays beside what it hangs from
    scroller = "(() => { let e = document.querySelector('.h-editor'); while (e && !(e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e })()"
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollIntoView({ block: 'start' })")
    # Near the top, so the column menu has room to open below its grip
    p.hover('.h-editor .h-table-wrap td >> nth=1')
    p.click('.h-tt-col')
    gap = "(() => { const m = document.querySelector('.h-tt-menu').getBoundingClientRect(), g = document.querySelector('.h-tt-col').getBoundingClientRect(); return [Math.round(m.top - g.bottom), Math.round(m.left - g.left)] })()"
    check('the table menu opens under its grip, with nothing to scroll sideways', wait_true(p, "!document.querySelector('.h-tt-menu').hidden") and wait_true(p, f"JSON.stringify({gap}) === '[4,0]'") and p.evaluate("(() => { const m = document.querySelector('.h-tt-menu'); return m.scrollWidth <= m.clientWidth })()"), p.evaluate(gap))
    top = p.evaluate(f"{scroller}.scrollTop")
    ed = p.evaluate("(() => { const r = document.querySelector('.h-editor').getBoundingClientRect(); return r.left + 40 })()")
    p.mouse.move(ed, 200); p.mouse.wheel(0, 300); p.wait_for_timeout(250)
    p.keyboard.press('PageDown'); p.wait_for_timeout(150)
    check('the page does not scroll while the table menu is open', p.evaluate(f"{scroller}.scrollTop") == top and p.evaluate(gap) == [4, 0], [top, p.evaluate(f"{scroller}.scrollTop")])
    rows = p.evaluate("(() => { const i = [...document.querySelectorAll('.h-tt-menu .h-menu-item')].map(x => x.getBoundingClientRect()); return Math.round(i[1].top - i[0].bottom) })()")
    check('menu rows keep a sliver between them', rows == 2, rows)
    p.keyboard.press('Escape')
    p.mouse.wheel(0, 300); p.wait_for_timeout(250)
    check('closing the menu lets the page scroll again', p.evaluate(f"{scroller}.scrollTop") > top)
    # A table low on the screen: its menu opens above the grip, inside the note's visible area and never under the top bar
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollIntoView({ block: 'end' })")
    p.wait_for_timeout(150)
    p.hover('.h-editor .h-table-wrap td >> nth=1')
    p.click('.h-tt-col')
    p.wait_for_selector('.h-tt-menu:not([hidden])')
    inside = f"(() => {{ const m = document.querySelector('.h-tt-menu').getBoundingClientRect(), s = {scroller}.getBoundingClientRect(); return [Math.round(m.top - s.top), Math.round(s.bottom - m.bottom)] }})()"
    check('a table menu stays inside the note\'s visible area', wait_true(p, f"({inside}).every(x => x >= 8)"), p.evaluate(inside))
    p.keyboard.press('Escape')
    # A table menu taller than its room scrolls inside itself, and stays where it was scrolled to
    p.set_viewport_size({'width': 1280, 'height': 560}); p.wait_for_timeout(150)
    p.evaluate("document.querySelector('.h-editor .h-table-wrap').scrollIntoView({ block: 'end' })")
    p.wait_for_timeout(150)
    p.hover('.h-editor .h-table-wrap td >> nth=1')
    p.click('.h-tt-col')
    p.wait_for_selector('.h-tt-menu:not([hidden])')
    menu = "document.querySelector('.h-tt-menu')"
    tall = wait_true(p, f"{menu}.scrollHeight > {menu}.clientHeight + 40")
    box = p.evaluate(f"(() => {{ const r = {menu}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] }})()")
    p.mouse.move(*box); p.mouse.wheel(0, 120)
    # Once the wheel has settled (two reads in a row agree), it must stay there
    after = -1
    for _ in range(20):
        p.wait_for_timeout(150)
        now = p.evaluate(f"{menu}.scrollTop")
        if now == after: break
        after = now
    p.wait_for_timeout(300)
    check('a tall table menu scrolls inside itself and stays scrolled', tall and after > 0 and p.evaluate(f"{menu}.scrollTop") == after, [tall, after, p.evaluate(f"{menu}.scrollTop")])
    p.keyboard.press('End'); p.wait_for_timeout(200)
    last = f"(() => {{ const m = {menu}.getBoundingClientRect(), i = [...{menu}.querySelectorAll('[role=menuitem]')].at(-1).getBoundingClientRect(); return document.activeElement === [...{menu}.querySelectorAll('[role=menuitem]')].at(-1) && i.bottom <= m.bottom + 1 && i.top >= m.top - 1 }})()"
    check('End walks to the last item and keeps it in view', p.evaluate(last), p.evaluate(f"{menu}.scrollTop"))
    p.keyboard.press('Escape')
    p.set_viewport_size({'width': 1280, 'height': 900}); p.wait_for_timeout(150)
    # The same for the app's own menus
    top = p.evaluate(f"{scroller}.scrollTop")
    p.click('.h-icon-btn[aria-haspopup=menu]:not(.h-tt-grip, .h-bh-grip) >> nth=-1')
    p.wait_for_selector('body > .h-menu [role=menuitem]')
    place = "(() => { const m = document.querySelector('body > .h-menu').getBoundingClientRect(), a = [...document.querySelectorAll('.h-icon-btn[aria-haspopup=menu]:not(.h-tt-grip, .h-bh-grip)')].at(-1).getBoundingClientRect(); return [Math.round(m.top - a.bottom), Math.round(m.right - a.right)] })()"
    wait_true(p, f"({place})[0] === 4")
    at = p.evaluate(place)
    p.mouse.move(ed, 300); p.mouse.wheel(0, 300); p.wait_for_timeout(250)
    check('the page does not scroll while a menu is open, and the menu stays by its button', p.evaluate(f"{scroller}.scrollTop") == top and p.evaluate(place) == at and at[0] == 4, [at, p.evaluate(place)])
    p.set_viewport_size({'width': 1100, 'height': 900}); p.wait_for_timeout(200)
    check('a menu follows its button when the window is resized', p.evaluate(place) == at, [at, p.evaluate(place)])
    p.set_viewport_size({'width': 1280, 'height': 900})
    p.keyboard.press('Escape')
    p.wait_for_selector('body > .h-menu', state='detached')
    p.mouse.wheel(0, 300); p.wait_for_timeout(250)
    check('and the page scrolls again once it closes', p.evaluate(f"{scroller}.scrollTop") > top)

    check('no page errors', not errors, errors)

    # A diagram or equation drawn before holds its size until it draws again: opening
    # the note in a new session doesn't push the text under them down
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    shifts = "window.__s = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) for (const s of e.sources || []) __s.push([s.node && (s.node.className || s.node.nodeName), Math.round(s.previousRect.y), Math.round(s.currentRect.y), Math.round(s.previousRect.height), Math.round(s.currentRect.height)]) }).observe({ type: 'layout-shift' })"
    for seen in (False, True):
        q = ctx.new_page()
        q.goto(URL); q.wait_for_selector('.h-editor h1'); q.wait_for_timeout(800)
        q.evaluate(shifts + "; __hatch.open('Projects/Solar sizing.md')")
        q.wait_for_selector('.h-rendered-mermaid svg'); q.wait_for_timeout(1500)
        moved = [s for s in q.evaluate('__s') if s[0] in ('P', 'H2') or 'h-rendered' in str(s[0])]
        q.close()
    check('a diagram and an equation drawn before keep their size when the note opens again', not moved, moved)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
