"""Templates: make the example, start a note from it, insert one with /template, and add a note from a collection.

Usage: python3 scripts/e2e-templates.py <url> [screenshot-dir]
"""
import datetime, json, sys, time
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
read = lambda p, path: p.evaluate(f"__hatch.state.vault.fs.readText({json.dumps(path)})")
today = datetime.date.today().isoformat()

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 820}, device_scale_factor=2 if SHOTS else 1)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # No templates yet: the picker offers to make one
    p.evaluate("__hatch.set({ templatePicker: 'new' })")
    p.wait_for_selector('.h-tpl-empty')
    check('the empty picker explains templates', 'Templates' in p.inner_text('.h-tpl-empty'))
    p.get_by_role('button', name='Make an example template').click()
    check('the example template is written and opened', wait_true(p, "__hatch.state.activePath === 'Templates/Meeting.md'"))

    # New note from template: variables filled, title from the file name
    p.evaluate("__hatch.set({ templatePicker: 'new' })")
    p.wait_for_selector('.h-tpl-item')
    if SHOTS: p.screenshot(path=f'{SHOTS}/templates-picker.png')
    p.keyboard.type('meet')
    p.keyboard.press('Enter')
    check('a new note opens', wait_true(p, "__hatch.state.activePath?.endsWith('Untitled.md')"))
    made = p.evaluate("__hatch.state.activePath")
    text = read(p, made) if made else ''
    check('the template is filled in', f'date: "{today}"' in text and '# Untitled' in text and '{{' not in text, text)

    # Insert into an existing note with /template
    p.evaluate("__hatch.state.vault.write('Plain.md', '---\\ndate: keep\\n---\\nHello\\n').then(() => __hatch.open('Plain.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Hello')")
    p.click('.h-editor p:has-text("Hello")')
    p.keyboard.press('End'); p.keyboard.press('Enter')
    p.keyboard.type('/templ')
    p.wait_for_selector('.h-slash [role=option]')
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-tpl-item')
    check('/template opens the insert picker', p.evaluate("__hatch.state.templatePicker") == 'insert')
    p.keyboard.press('Enter')
    check('the template text lands in the note', wait_true(p, "document.querySelector('.h-editor').innerText.includes('Next steps')"))
    p.wait_for_timeout(900)
    plain = read(p, 'Plain.md')
    check('the note keeps its own properties and gains the rest', 'date: keep' in plain and 'meeting' in plain and '# Plain' in plain and plain.index('Hello') < plain.index('Next steps'), plain)
    check('the slash text is gone', '/templ' not in plain, plain)

    # /page makes a page inside this one, links it where the caret was and opens it
    p.click('.h-editor p:has-text("Hello")')
    p.keyboard.press('End'); p.keyboard.press('Enter')
    p.keyboard.type('/page')
    p.wait_for_selector('.h-slash [role=option]')
    check('/page is offered first', 'Page' in p.inner_text('.h-slash [role=option][aria-selected=true]'))
    p.keyboard.press('Enter')
    check('the new page opens', wait_true(p, "__hatch.state.activePath === 'Plain/Untitled.md'"))
    plain = read(p, 'Plain.md')
    check('the note links its new page', '[[Plain/Untitled]]' in plain and '/page' not in plain, plain)
    p.evaluate("__hatch.open('Plain.md')")
    p.wait_for_selector('.h-editor .h-wikilink')
    check('the link to it is drawn as a page, with its icon', wait_true(p, "!!document.querySelector('.h-editor p.h-page-block .h-page-block-icon svg')"))
    # A press on the row, past the title, selects the page instead of leaving a caret floating at the row's end
    row = p.locator('.h-editor p.h-page-block').first.bounding_box()
    p.mouse.click(row['x'] + row['width'] - 30, row['y'] + row['height'] / 2)
    check('pressing a page row selects its link, with no stray caret', wait_true(p, "!!document.querySelector('.h-editor p.h-page-block .h-wikilink.ProseMirror-selectednode') && !getSelection().isCollapsed") and p.evaluate("__hatch.state.activePath") == 'Plain.md')
    check('a caret after a page link sits at the end of its title', p.evaluate("[...document.querySelectorAll('.h-editor p.h-page-block')].every(r => { const l = r.querySelector('.h-wikilink').getBoundingClientRect().right; const s = r.querySelector('.h-wikilink + img.ProseMirror-separator'); return !s || Math.abs(s.getBoundingClientRect().left - l) < 1 })"))
    p.click('.h-editor p:has-text("Hello")')
    p.keyboard.press('End'); p.keyboard.press('Enter')
    p.keyboard.type('/page')
    p.wait_for_selector('.h-slash [role=option]')
    p.keyboard.press('Enter')
    check('a second page goes in the same folder', wait_true(p, "__hatch.state.activePath === 'Plain/Untitled 1.md'"))
    check('its title is ready to type over', wait_true(p, "document.activeElement?.classList.contains('h-inline-title') && document.activeElement.value === 'Untitled 1' && document.activeElement.selectionEnd === 10"))
    p.keyboard.type('Budget')
    p.keyboard.press('Enter')
    check('naming it renames the file and the link follows', wait_true(p, "__hatch.state.activePath === 'Plain/Budget.md'") and wait_true(p, "__hatch.state.vault.read('Plain.md').then(t => t.includes('[[Plain/Budget]]'))"), read(p, 'Plain.md'))
    check('Enter goes on to the note', wait_true(p, "document.activeElement?.classList.contains('ProseMirror')"))
    p.evaluate("__hatch.state.vault.write('Headed.md', '# Headed\\n\\nText\\n').then(() => __hatch.open('Headed.md'))")
    check('a note with its own heading shows no second title', wait_true(p, "document.querySelector('.h-editor > h1:first-child')?.textContent === 'Headed' && getComputedStyle(document.querySelector('.h-inline-title-box')).display === 'none'"))
    p.evaluate("__hatch.open('Plain.md')")
    p.wait_for_selector('.h-editor .h-wikilink')

    # Settings: the folder is saved in Obsidian's file
    p.evaluate("__hatch.state.vault.fs.writeText('.obsidian/templates.json', JSON.stringify({ folder: 'Templates', dateFormat: 'DD.MM.YYYY' }))")

    # A collection's New button makes a note that matches the view
    base = 'filters:\n  and:\n    - file.inFolder("Tasks")\n    - status == "todo"\nviews:\n  - type: table\n    name: Todo\n'
    p.evaluate(f"__hatch.state.vault.write('Tasks/Seed.md', '---\\nstatus: todo\\n---\\n').then(() => __hatch.state.vault.fs.writeText('Tasks.base', {json.dumps(base)})).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Tasks.base'))")
    p.wait_for_selector('.h-base-new')
    p.click('.h-base-new')
    check('New opens a note in the folder', wait_true(p, "__hatch.state.activePath === 'Tasks/Untitled.md'"))
    p.wait_for_timeout(300)
    check('the note has the property the view filters on', 'status: todo' in read(p, 'Tasks/Untitled.md'))

    # A board column's New sets that column's value
    board = 'filters:\n  and:\n    - file.inFolder("Tasks")\nviews:\n  - type: board\n    name: Board\n    groupBy:\n      property: status\n      direction: ASC\n'
    p.evaluate(f"__hatch.state.vault.write('Tasks/Done one.md', '---\\nstatus: done\\n---\\n').then(() => __hatch.state.vault.fs.writeText('Board.base', {json.dumps(board)})).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Board.base'))")
    p.wait_for_selector('.h-base-col')
    p.locator('.h-base-col', has_text='done').locator('.h-base-newrow').click()
    check('a column\'s New lands in that column', wait_true(p, "__hatch.state.activePath?.startsWith('Tasks/Untitled ')") and 'status: done' in read(p, p.evaluate('__hatch.state.activePath')), p.evaluate("__hatch.state.activePath"))

    # The gallery copies a collection into its own folder and opens it
    p.evaluate("__hatch.set({ galleryOpen: true })")
    p.wait_for_selector('.h-gallery-card')
    p.click('.h-gallery-card:has-text("Reading list")')
    if SHOTS: p.wait_for_timeout(300); p.screenshot(path=f'{SHOTS}/templates-gallery.png')
    p.click('.h-gallery-detail button:has-text("Add to vault")')
    check('a gallery collection opens with its notes', wait_true(p, "__hatch.state.activePath === 'Reading list/Reading list.base'") and wait_true(p, "document.querySelectorAll('.h-base-bcard').length === 3"))
    p.locator('.h-base-col', has_text='reading').locator('.h-base-newrow').click()
    check('New starts from the view\'s template', wait_true(p, "__hatch.state.activePath?.startsWith('Reading list/Untitled')") and (lambda t: 'Why I picked it' in t and 'status: reading' in t)(read(p, p.evaluate('__hatch.state.activePath'))), read(p, p.evaluate('__hatch.state.activePath')))
    check('its template joins the templates folder', 'Templates/Book.md' in p.evaluate("__hatch.state.vault.allNotes().map(n => n.path)"))

    # A setup: opened on its category, it adds a folder that works together. Its home page shows collections of its own notes
    p.evaluate("__hatch.set({ galleryOpen: 'Setups' })")
    p.wait_for_selector('.h-gallery-card:has-text("Goals and focus")')
    check('the gallery opens on Setups', p.locator('.h-gallery-card').count() == 5, p.locator('.h-gallery-card').count())
    p.click('.h-gallery-card:has-text("Goals and focus")')
    check('a setup lists its folders, not every file', 'Sessions, 5 notes' in p.inner_text('.h-gallery-files'), p.inner_text('.h-gallery-files'))
    p.click('.h-gallery-detail button:has-text("Add to vault")')
    check('a setup opens its home page', wait_true(p, "__hatch.state.activePath === 'Goals and focus/Start here.md'"))
    check('its goals and sessions show in the page', wait_true(p, "document.querySelectorAll('.h-base-bcard').length === 3") and wait_true(p, "document.querySelectorAll('.h-base-embed tbody tr, .h-base-embed [role=row]').length >= 5"))

    check('no page errors', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
