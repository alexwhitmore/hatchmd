"""Edit a note's properties where you see them: values, lists and tags, rename, delete, add one.

Usage: python3 scripts/e2e-properties.py <url> [screenshot dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

base = sys.argv[1].rstrip('/')
url = base + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

NOTE = 'Trip.md'
text = '---\nstatus: planning\nbudget: 1200\ndue: 2026-12-20\nbooked: false\ntags:\n  - travel\n  - cabin\n---\n# Trip\n\nThe body stays as it is.\n'

def file(p):
    p.wait_for_timeout(900)
    return p.evaluate(f"__hatch.state.vault.read({NOTE!r})")

def prop(p, key):
    return p.locator('.h-prop', has=p.locator('.h-prop-key', has_text=key))

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 860})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.state.vault.write({NOTE!r}, {text!r}).then(() => __hatch.open({NOTE!r}))")
    p.wait_for_selector('.h-prop-key >> text=status')
    if SHOTS: p.screenshot(path=f'{SHOTS}/props-light.png', clip={'x': 260, 'y': 60, 'width': 760, 'height': 300})

    # -- text --------------------------------------------------------------------------
    prop(p, 'status').locator('.h-prop-edit').click()
    field = prop(p, 'status').locator('input')
    check('a value turns into a field', field.input_value() == 'planning')
    field.fill('booked in')
    p.keyboard.press('Enter')
    check('Enter saves it', 'status: booked in' in file(p))
    check('and focus goes back to the value', p.evaluate("document.activeElement?.classList.contains('h-prop-edit')"))
    prop(p, 'status').locator('.h-prop-edit').click()
    prop(p, 'status').locator('input').fill('nope')
    p.keyboard.press('Escape')
    check('Escape leaves it as it was', 'status: booked in' in file(p))

    # -- number, date, checkbox -----------------------------------------------------------
    prop(p, 'budget').locator('.h-prop-edit').click()
    check('a number gets a number field', prop(p, 'budget').locator('input').get_attribute('type') == 'number')
    prop(p, 'budget').locator('input').fill('1500')
    p.keyboard.press('Enter')
    check('and stays a number', 'budget: 1500' in file(p))
    check('a date shows as a date', 'Dec 20, 2026' in prop(p, 'due').inner_text(), prop(p, 'due').inner_text())
    prop(p, 'due').locator('.h-prop-edit').click()
    check('and edits with a date field', prop(p, 'due').locator('input').get_attribute('type') == 'date')
    p.keyboard.press('Escape')
    prop(p, 'booked').locator('input[type=checkbox]').click()
    check('a checkbox saves as it changes', 'booked: true' in file(p))

    # -- lists and tags -----------------------------------------------------------------
    tags = prop(p, 'tags')
    check('tags show as chips', tags.locator('.h-tag-chip').count() == 2)
    tags.hover()
    tags.locator('button[aria-label="Add to tags"]').click()
    p.keyboard.type('winter')
    p.keyboard.press('Enter')
    p.keyboard.type('half typed')
    p.keyboard.press('Escape')
    check('a tag is added', '- winter' in file(p) and tags.locator('.h-tag-chip').count() == 3)
    p.wait_for_timeout(300)
    check('Escape drops what was half typed', 'half typed' not in file(p))
    item = tags.locator('.h-prop-item', has_text='cabin')
    before = item.evaluate("e => e.querySelector('.h-tag-chip').getBoundingClientRect().width")
    item.hover()
    p.wait_for_timeout(200)
    geo = item.evaluate("e => { const c = e.querySelector('.h-tag-chip').getBoundingClientRect(), x = e.querySelector('.h-prop-remove').getBoundingClientRect(); return [c.width, c.right, x.left] }")
    check('hovering a tag moves nothing, and its x sits after the name, not on it', geo[0] == before and geo[2] >= geo[1] - 0.5, f'{before} {geo}')
    tags.locator('button[aria-label="Remove cabin from tags"]').click()
    out = file(p)
    check('the x takes one out', '- cabin' not in out and '- travel' in out, out[:160])

    # -- rename and delete ----------------------------------------------------------------
    prop(p, 'status').locator('.h-prop-name').click()
    p.locator('.h-menu-item', has_text='Rename').click()
    p.keyboard.press('Control+a'); p.keyboard.type('stage'); p.keyboard.press('Enter')
    out = file(p)
    check('rename keeps the value under the new name', 'stage: booked in' in out and 'status:' not in out, out[:160])
    prop(p, 'budget').locator('.h-prop-name').click()
    p.locator('.h-menu-item', has_text='Delete property').click()
    check('delete takes it out', 'budget' not in file(p))
    p.locator('.h-toast', has_text='Deleted budget').locator('.h-toast-action', has_text='Undo').click()
    p.wait_for_timeout(400)
    check('Undo puts it back with its value', 'budget: 1500' in file(p), file(p)[:200])
    prop(p, 'budget').locator('.h-prop-name').click()
    p.locator('.h-menu-item', has_text='Delete property').click()
    p.wait_for_timeout(300)

    # -- add a property -----------------------------------------------------------------
    p.locator('.h-page').hover()
    p.locator('.h-prop-add').click()
    p.wait_for_selector('.h-prop-new')
    check('the name field has focus', p.evaluate("document.activeElement?.getAttribute('aria-label')") == 'Property name')
    p.keyboard.type('stage')
    check('a name the note has is refused', p.locator('.h-prop-problem').inner_text() == 'This note already has it')
    p.keyboard.press('Control+a'); p.keyboard.type('nights')
    p.locator('.h-prop-new [role=radio]', has_text='Number').click()
    if SHOTS: p.screenshot(path=f'{SHOTS}/props-add-light.png', clip={'x': 240, 'y': 60, 'width': 600, 'height': 420})
    p.locator('.h-prop-new button[type=submit]').click()
    p.wait_for_selector('.h-prop-key >> text=nights')
    check('adding a number property writes 0 and opens it to edit', 'nights: 0' in file(p) and prop(p, 'nights').locator('input').count() == 1)
    p.keyboard.type('4'); p.keyboard.press('Control+a'); p.keyboard.type('4'); p.keyboard.press('Enter')
    out = file(p)
    check('the new value is saved', 'nights: 4' in out, out[:200])
    check('the body is untouched', out.endswith('# Trip\n\nThe body stays as it is.\n'), repr(out[-60:]))

    p.locator('.h-page').hover()
    p.locator('.h-prop-add').click()
    p.wait_for_selector('.h-prop-new')
    p.keyboard.type('cover')
    check('a name the page header uses is refused', p.locator('.h-prop-problem').inner_text() == 'Hatch uses this name for the page header')
    p.keyboard.press('Control+a'); p.keyboard.type('host')
    p.locator('.h-prop-new button[type=submit]').click()
    p.wait_for_selector('.h-prop-key >> text=host')
    check('a text property starts empty and opens to edit', 'host:' in file(p) and prop(p, 'host').locator('input').count() == 1, file(p)[:200])
    p.keyboard.press('Escape')
    prop(p, 'stage').locator('.h-prop-edit').click()
    p.keyboard.press('Control+a'); p.keyboard.press('Delete'); p.keyboard.press('Enter')
    p.wait_for_timeout(300)
    check('clearing a value keeps the property, empty', '\nstage:\n' in file(p) and prop(p, 'stage').count() == 1, file(p)[:200])

    # -- a link to a note ------------------------------------------------------------------
    p.evaluate("__hatch.state.vault.write('Lisbon.md', '# Lisbon\\n').then(() => __hatch.setNoteProperty('Trip.md', 'place', '[[Lisbon]]'))")
    p.wait_for_selector('.h-prop-link')
    check('a link shows as its note name', prop(p, 'place').locator('.h-prop-link').inner_text() == 'Lisbon', prop(p, 'place').inner_text())
    prop(p, 'place').locator('.h-prop-link').click()
    p.wait_for_function("__hatch.state.activePath === 'Lisbon.md'", timeout=4000)
    check('pressing it opens the note', p.evaluate("__hatch.state.activePath") == 'Lisbon.md')
    p.evaluate(f"__hatch.open({NOTE!r})")
    p.wait_for_selector('.h-prop-link')
    prop(p, 'place').locator('.h-prop-link-edit').click()
    check('the pencil edits it as written', prop(p, 'place').locator('input').input_value() == '[[Lisbon]]')
    p.keyboard.press('Escape')

    # -- a locked note --------------------------------------------------------------------
    p.evaluate(f"__hatch.setLocked({NOTE!r}, true)")
    p.wait_for_selector('.h-locked')
    check('a locked note shows properties without editing', p.locator('.h-prop-edit').count() == 0 and p.locator('.h-prop-add').count() == 0 and p.locator('.h-prop-key >> text=stage').count() == 1)
    p.evaluate(f"__hatch.setLocked({NOTE!r}, false)")

    if SHOTS:
        p.evaluate("__hatch.toggleDark()")
        p.wait_for_timeout(500)
        p.screenshot(path=f'{SHOTS}/props-dark.png', clip={'x': 260, 'y': 60, 'width': 760, 'height': 300})
        p.evaluate("__hatch.toggleDark()")

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
