"""Hatch's Select (components/Select.tsx): its list is a Hatch menu, not the
operating system's, and it works by pointer and keyboard, on a page and
inside a dialog, the way a native select does.

Usage: python3 scripts/e2e-select.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

ACTIVE = "document.querySelector('[role=listbox] [data-active]')?.textContent"

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))

    # -- On a page: the kit's example
    p.goto(BASE + '/?e2e&kit'); p.wait_for_selector('.h-kit')
    box = p.get_by_role('combobox', name='Select')
    check('no native select among the kit controls (a form component in a note keeps one: it is page content, published as is)', p.locator('select:not(.hb-form select)').count() == 0)
    check('the box shows the chosen option', box.inner_text() == 'Second' and box.get_attribute('aria-expanded') == 'false')

    box.click()
    lst = p.get_by_role('listbox', name='Select')
    lst.wait_for()
    check('a press opens a Hatch menu, named after the field', lst.get_attribute('class').startswith('h-menu') and box.get_attribute('aria-expanded') == 'true')
    check('the chosen option is marked and highlighted', lst.get_by_role('option', name='Second').get_attribute('aria-selected') == 'true' and p.evaluate(ACTIVE) == 'Second')
    r_box, r_list = box.bounding_box(), lst.bounding_box()
    check('the list opens under the box, at least as wide', r_list['y'] >= r_box['y'] + r_box['height'] and r_list['width'] >= r_box['width'] - 1 and abs(r_list['x'] - r_box['x']) < 2, [r_box, r_list])
    check('focus stays on the box', p.evaluate("document.activeElement?.getAttribute('role')") == 'combobox')
    lst.get_by_role('option', name='Not available').click(force=True)
    check('a disabled option does nothing', lst.is_visible() and box.inner_text() == 'Second')
    lst.get_by_role('option', name='First').click()
    check('pressing an option picks it and closes the list', box.inner_text() == 'First' and p.get_by_role('listbox').count() == 0)
    check('focus is back on the box', p.evaluate("document.activeElement?.getAttribute('role')") == 'combobox')

    # Keyboard: arrows open on the chosen one, skip disabled options, Enter picks
    p.keyboard.press('ArrowDown'); lst.wait_for()
    check('Down opens the list on the chosen option', p.evaluate(ACTIVE) == 'First')
    check('the box points at the highlighted option', box.get_attribute('aria-activedescendant') == p.evaluate("document.querySelector('[role=listbox] [data-active]').id"))
    p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown')
    check('Down stops at the last usable option', p.evaluate(ACTIVE) == 'Second')
    p.keyboard.press('Home')
    check('Home goes to the first', p.evaluate(ACTIVE) == 'First')
    p.keyboard.press('End'); p.keyboard.press('Enter')
    check('Enter picks the highlighted option', box.inner_text() == 'Second' and p.get_by_role('listbox').count() == 0)
    p.keyboard.press('f'); lst.wait_for()
    check('typing a letter opens on the option that starts with it', p.evaluate(ACTIVE) == 'First')
    p.keyboard.press('Escape')
    check('Escape closes without changing it', box.inner_text() == 'Second' and p.get_by_role('listbox').count() == 0)
    box.click(); lst.wait_for()
    p.mouse.click(5, 790)
    check('a press outside closes it', p.get_by_role('listbox').count() == 0 and box.inner_text() == 'Second')

    # Safari on a Mac doesn't focus a button when it's clicked, so the box takes focus itself.
    # A scripted click brings no focus either, in any browser
    p.evaluate("document.activeElement?.blur()")
    box.evaluate("el => el.click()"); lst.wait_for()
    check('a click that brings no focus still puts it on the box', p.evaluate("document.activeElement?.getAttribute('role')") == 'combobox')
    p.keyboard.press('Home'); p.keyboard.press('Enter')
    check('so the keys work after opening by mouse', box.inner_text() == 'First' and p.get_by_role('listbox').count() == 0)

    # -- Inside a dialog: Settings > AI
    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('ai')")
    provider = p.get_by_role('combobox', name='Provider')
    provider.wait_for()
    check('Settings has no native selects', p.locator('dialog select').count() == 0)
    provider.click()
    lst = p.get_by_role('listbox', name='Provider')
    lst.wait_for()
    check('inside a dialog the list sits in the dialog, so it can be used', p.evaluate("!!document.querySelector('dialog[open] [role=listbox]')"))
    lst.get_by_role('option', name='OpenAI-compatible').click()
    check('picking in a dialog works', provider.inner_text() == 'OpenAI-compatible')
    provider.click(); lst.wait_for()
    p.keyboard.press('Escape')
    check('Escape closes the list, not Settings', p.get_by_role('listbox').count() == 0 and p.locator('dialog[open]').count() == 1)
    provider.click(); lst.get_by_role('option', name='Anthropic').click()

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
