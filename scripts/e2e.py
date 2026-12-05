"""Drive the web build like a user and check what lands on disk.

Usage: python3 scripts/e2e.py <url>
"""
import base64, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

url = sys.argv[1].rstrip('/') + '/?e2e'
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

read = lambda page, p: page.evaluate('p => __hatch.state.vault.read(p)', p)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    page = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url)
    page.wait_for_selector('.h-editor h1')
    original = read(page, 'Welcome.md')

    # 1. Opening a note does not touch the file
    page.wait_for_timeout(600)
    check('opening a note leaves it byte-identical', read(page, 'Welcome.md') == original)

    # 2. Typing at the end saves only that change
    page.click('.h-editor h1')
    page.keyboard.press('Control+End')
    page.keyboard.type(' Typed **bold** here.')
    page.wait_for_timeout(700)
    after = read(page, 'Welcome.md')
    check('typing saves with markdown input rules', after.endswith("or today's [[Journal/2026-11-28|journal]]. Typed **bold** here.\n"), after[-90:])
    check('untouched blocks stay byte-identical', after.startswith(original.rsplit('\n\nNext up', 1)[0]))

    # 3. New blocks via markdown shortcuts
    page.keyboard.press('Enter')
    page.keyboard.type('## Shortcut heading')
    page.keyboard.press('Enter')
    page.keyboard.type('- [ ] a task')
    page.keyboard.press('Enter')
    page.keyboard.type('second task')
    page.wait_for_timeout(700)
    after = read(page, 'Welcome.md')
    check('heading and task shortcuts serialize', after.endswith('## Shortcut heading\n\n- [ ] a task\n- [ ] second task\n'), repr(after[-80:]))

    # 3b. A bullet or task list typed right after a numbered list starts its own list
    page.keyboard.press('Enter'); page.keyboard.press('Enter')
    page.keyboard.type('1. first')
    page.keyboard.press('Enter')
    page.keyboard.type('second')
    page.keyboard.press('Enter'); page.keyboard.press('Enter')
    page.keyboard.type('- bullet')
    page.keyboard.press('Enter'); page.keyboard.press('Enter')
    page.keyboard.type('3. third')
    page.keyboard.press('Enter'); page.keyboard.press('Enter')
    page.keyboard.type('- [ ] todo')
    page.wait_for_timeout(700)
    after = read(page, 'Welcome.md')
    check('a bullet list after a numbered list stays a bullet list', after.endswith('1. first\n2. second\n\n- bullet\n\n3. third\n\n- [ ] todo\n'), repr(after[-90:]))

    # 4. Clicking a checkbox toggles it on disk
    page.click('li.task .h-check >> nth=0')
    page.wait_for_timeout(700)
    check('checkbox toggles on disk', '- [x] a task' in read(page, 'Welcome.md'))

    # 5. Wikilink typed then clicked creates and opens the note
    page.keyboard.press('Control+End')
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    page.keyboard.type('See [[Brand New Note]]')
    page.wait_for_timeout(500)
    # A click selects the link and shows where it goes, with Edit, Open and Remove
    page.click('.h-wikilink[data-target="Brand New Note"]')
    page.wait_for_timeout(300)
    check('clicking a note link shows its toolbar', page.evaluate("!document.querySelector('.h-bubble').hidden && document.querySelector('.h-bubble .h-bubble-href')?.textContent === 'Brand New Note'"), page.evaluate("document.querySelector('.h-bubble')?.innerText"))
    page.click('.h-bubble [aria-label="Open note"]')
    page.wait_for_timeout(600)
    active = page.evaluate('__hatch.state.activePath')
    check('Open in that toolbar creates and opens an unresolved note', active == 'Brand New Note.md', active)
    page.evaluate("__hatch.open('Welcome.md')")
    page.wait_for_timeout(500)
    # Cmd/Ctrl+click still opens straight away
    page.click('.h-wikilink[data-target="Brand New Note"]', modifiers=['Control'])
    page.wait_for_timeout(600)
    active = page.evaluate('__hatch.state.activePath')
    check('Cmd/Ctrl+click opens a note link', active == 'Brand New Note.md', active)

    # 6. Pasting an image stores it next to the note
    page.click('.h-editor h1')
    page.keyboard.press('Control+End')
    page.evaluate('''b64 => {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
        const file = new File([bytes], 'image.png', { type: 'image/png' })
        const dt = new DataTransfer(); dt.items.add(file)
        document.querySelector('.h-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }''', base64.b64encode(PNG).decode())
    page.wait_for_timeout(900)
    md = read(page, 'Brand New Note.md')
    files = page.evaluate("__hatch.state.vault.attachmentsFor('Brand New Note.md')")
    check('pasted image saved in <note>.assets/', len(files) == 1 and files[0].startswith('Brand New Note.assets/Pasted image'), str(files))
    check('pasted image linked relatively', '](<Brand New Note.assets/Pasted image' in md, md)
    check('attachment folder hidden from the tree', '.assets' not in page.inner_text('.h-tree'))
    check('pasted image renders', page.locator('.h-image.ready img').count() == 1)

    # 7. Palette search opens a note by keyboard
    page.keyboard.press('Control+k')
    page.keyboard.type('red ris')
    page.keyboard.press('Enter')
    page.wait_for_timeout(500)
    check('palette opens the right note', page.evaluate('__hatch.state.activePath') == 'Reading/Red Rising.md')

    # 8. Pasting markdown text becomes rich content
    page.click('.h-editor h1')
    page.keyboard.press('Control+End')
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')  # an empty list item lifts out of the list
    page.evaluate('''() => {
        const dt = new DataTransfer(); dt.setData('text/plain', '> [!note] Pasted\\n> with **bold**')
        document.querySelector('.h-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }''')
    page.wait_for_timeout(700)
    check('pasted markdown becomes a callout', page.locator('.h-callout[data-callout="note"]').count() == 1)
    check('pasted markdown saves as markdown', '> [!note] Pasted\n> with **bold**' in read(page, 'Reading/Red Rising.md'))

    # 9. Undo works through history
    page.keyboard.press('Control+z')
    page.wait_for_timeout(700)
    check('undo removes the paste', '[!note]' not in read(page, 'Reading/Red Rising.md'))

    # 9b. A foldable callout folds and opens from its title without touching the file
    page.click('.h-editor h1')
    page.keyboard.press('Control+End')
    page.keyboard.press('Enter')
    page.keyboard.press('Enter')
    page.evaluate('''() => {
        const dt = new DataTransfer(); dt.setData('text/plain', '> [!tip]- Folded tip\\n> hidden body')
        document.querySelector('.h-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }''')
    page.wait_for_timeout(700)
    page.click('.h-editor h1')
    page.wait_for_timeout(200)
    tip = page.locator('.h-callout[data-callout="tip"]')
    check('a callout the caret was in stays open', tip.locator('.h-callout-fold').get_attribute('aria-expanded') == 'true')
    tip.locator('.h-callout-title').click()
    page.wait_for_timeout(200)
    check('its title folds it', tip.evaluate('(el) => el.classList.contains("h-callout-shut") && getComputedStyle(el.querySelector(".h-callout-body")).display === "none"'))
    check('its chevron says it is shut', tip.locator('.h-callout-fold').get_attribute('aria-expanded') == 'false')
    tip.locator('.h-callout-title').click()
    page.wait_for_timeout(200)
    check('the title opens it again', not tip.evaluate('(el) => el.classList.contains("h-callout-shut")'))
    check('opening it leaves the file as written', '> [!tip]- Folded tip\n> hidden body' in read(page, 'Reading/Red Rising.md'))
    page.keyboard.press('Control+z')
    page.wait_for_timeout(700)

    # 10. Opening a note and a canvas right after it: the note's late text has no editor to land in
    for wait in ['', 'await new Promise(requestAnimationFrame);', 'await new Promise((r) => setTimeout(r, 5));', 'await new Promise((r) => setTimeout(r, 30));']:
        page.evaluate("async () => { __hatch.open('Welcome.md'); %s __hatch.open('Projects/Cabin board.canvas') }" % wait)
        page.wait_for_selector('.h-canvas')
        page.wait_for_timeout(300)
        page.evaluate("__hatch.open('Reading/Red Rising.md')")
        page.wait_for_function("document.querySelector('.h-editor h1')?.textContent.includes('Red Rising')")
    check('a note opened just before a canvas does no harm', not errors, '; '.join(errors))
    check('and the notes are as they were', read(page, 'Welcome.md').startswith('---') or '# Welcome' in read(page, 'Welcome.md'))

    check('no page errors', not errors, '; '.join(errors))
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
