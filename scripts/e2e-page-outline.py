"""Headings at the edge of a long note: marks at rest, a list on hover, jump to a heading.
The end of the page marks the last heading, in the marks and the Outline panel alike.

Usage: python3 scripts/e2e-page-outline.py <url> [screenshot dir]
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

para = 'A paragraph long enough to take up some room on the page, so the note scrolls. ' * 6
body = '# Field guide\n\n' + ''.join(f'## Part {n}\n\n{para}\n\n{para}\n\n### Detail {n}\n\n{para}\n\n' for n in range(1, 6))
OUTLINE = '.h-page-outline'
LIST = '.h-page-outline-list'

def hover_ticks(p):
    box = p.locator('.h-page-ticks').bounding_box()
    p.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)

with sync_playwright() as pw:
    b = launch(pw)
    ctx = b.new_context(viewport={'width': 1400, 'height': 860})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    check('a short note has no marks', p.locator(OUTLINE).count() == 0)
    p.evaluate(f"__hatch.state.vault.write('Field guide.md', {body!r}).then(() => __hatch.open('Field guide.md'))")
    p.wait_for_selector(OUTLINE)
    check('one mark per heading', p.locator('.h-page-tick').count() == 11, str(p.locator('.h-page-tick').count()))
    check('the list waits out of sight', p.evaluate(f"getComputedStyle(document.querySelector('{LIST}')).opacity") == '0')
    check('the first heading is lit at the top', p.locator('.h-page-tick').nth(0).get_attribute('class').endswith('current'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/outline-ticks-light.png', clip={'x': 1100, 'y': 40, 'width': 300, 'height': 340})

    hover_ticks(p)
    p.wait_for_timeout(300)
    check('pointing at the marks shows the headings', p.evaluate(f"getComputedStyle(document.querySelector('{LIST}')).opacity") == '1')
    if SHOTS: p.screenshot(path=f'{SHOTS}/outline-list-light.png', clip={'x': 1100, 'y': 40, 'width': 300, 'height': 420})
    p.locator('.h-page-outline-item', has_text='Part 2').click()
    p.wait_for_timeout(1500)
    cur = p.locator('.h-page-outline-item[aria-current]').inner_text()
    check('a heading jumps there and becomes the current one', cur == 'Part 2', cur)
    check('the address names the heading', 'part-2' in p.url, p.url)

    p.mouse.move(600, 400)
    p.evaluate("__hatch.togglePanel('outline:outline')")
    p.wait_for_timeout(200)
    check('hidden while the outline panel is open', p.locator(OUTLINE).count() == 0)
    p.evaluate("__hatch.togglePanel('outline:outline')")

    p.set_viewport_size({'width': 900, 'height': 860})
    p.wait_for_timeout(200)
    check('hidden on a narrow window', not p.locator(OUTLINE).is_visible())
    p.set_viewport_size({'width': 1400, 'height': 860})

    # keyboard: Tab into the list from the end of the editor's tab order shows it
    p.locator('.h-page-outline-item').first.focus()
    p.wait_for_timeout(300)
    check('keyboard focus opens the list', p.evaluate(f"getComputedStyle(document.querySelector('{LIST}')).opacity") == '1')

    if SHOTS:
        p.evaluate("__hatch.toggleDark()")
        hover_ticks(p)
        p.wait_for_timeout(300)
        p.screenshot(path=f'{SHOTS}/outline-list-dark.png', clip={'x': 1100, 'y': 40, 'width': 300, 'height': 420})
        p.evaluate("__hatch.toggleDark()")

    # The end of the page: short last sections never reach the top, but the last one is marked there
    garden = '# Raised beds\n\n' + ''.join(f'## {t}\n\n{para}\n\n{para}\n\n{para}\n\n' for t in ['Layout', 'Materials']) + '## What goes where\n\nTomatoes at the back.\n\n## Notes\n\nWater in the morning.\n'
    p.evaluate(f"__hatch.state.vault.write('Raised beds.md', {garden!r}).then(() => __hatch.open('Raised beds.md'))")
    p.wait_for_function("document.querySelectorAll('.h-page-tick').length === 5")
    to_bottom = "(() => { const s = document.querySelector('.h-editor').closest('.h-scroll'); s.scrollTop = s.scrollHeight })()"
    p.evaluate(to_bottom)
    p.wait_for_timeout(300)
    lit = p.evaluate("[...document.querySelectorAll('.h-page-tick')].findIndex((t) => t.classList.contains('current'))")
    check('at the end of the page the last mark is lit', lit == 4, str(lit))
    p.evaluate("__hatch.togglePanel('outline:outline')")
    p.wait_for_selector('.h-outline-item')
    p.wait_for_timeout(300)
    cur = p.locator('.h-outline-item[aria-current]').inner_text()
    check('at the end of the page the panel marks the last heading', cur == 'Notes', cur)
    p.evaluate("(() => { const s = document.querySelector('.h-editor').closest('.h-scroll'); s.scrollTop = 0 })()")
    p.wait_for_timeout(300)
    p.locator('.h-outline-item', has_text='What goes where').click()
    p.wait_for_timeout(1200)
    cur = p.locator('.h-outline-item[aria-current]').inner_text()
    check('a short section jumped to stays marked', cur == 'What goes where', cur)
    p.mouse.move(600, 400)
    p.mouse.wheel(0, 400)
    p.wait_for_timeout(400)
    cur = p.locator('.h-outline-item[aria-current]').inner_text()
    check('scrolling by hand at the end marks the last heading again', cur == 'Notes', cur)
    p.evaluate("__hatch.togglePanel('outline:outline')")

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
