"""Previews of linked notes: rest on a [[link]] to read the note, move into the card, open it.

Usage: python3 scripts/e2e-link-preview.py <url> [screenshot dir]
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

CARD = '.h-link-preview'
target = '# Cabin trip\n\n## Packing\n\n- Boots\n- Rain jacket\n- Headlamp\n\nThe road in washes out after heavy rain, so check the forecast. See [[Reading list]].\n\n' + 'More notes about the trip. ' * 40
source = '# Plans\n\nNext up is the [[Cabin trip]], then [[Nowhere yet]].\n\n' + 'Filler line.\n\n' * 30

def show(p, sel):
    p.mouse.move(640, 760)
    box = p.locator(sel).first.bounding_box()
    p.mouse.move(box['x'] + 4, box['y'] + box['height'] / 2)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.state.vault.write('Cabin trip.md', {target!r}).then(() => __hatch.state.vault.write('Plans.md', {source!r})).then(() => __hatch.open('Plans.md'))")
    p.wait_for_selector('.h-editor .h-wikilink[data-target="Cabin trip"]')
    LINK = '.h-editor .h-wikilink[data-target="Cabin trip"]'

    show(p, LINK)
    p.wait_for_timeout(150)
    check('not at once', p.locator(CARD).count() == 0)
    p.wait_for_selector(CARD, timeout=2000)
    check('after a short rest, the note shows', 'Cabin trip' in p.locator(f'{CARD} .h-link-preview-title').inner_text())
    p.wait_for_function("document.querySelector('.h-link-preview-body')?.textContent.includes('Rain jacket')")
    check('its start is drawn like a note', p.locator(f'{CARD} h2').count() == 1 and p.locator(f'{CARD} li').count() == 3)
    lb, cb = p.locator(LINK).first.bounding_box(), p.locator(CARD).bounding_box()
    check('just under the link', 0 <= cb['y'] - (lb['y'] + lb['height']) <= 10, f'{lb} {cb}')
    if SHOTS: p.screenshot(path=f'{SHOTS}/link-preview-light.png', clip={'x': max(0, cb['x'] - 40), 'y': max(0, lb['y'] - 30), 'width': 460, 'height': 380})

    # moving into the card keeps it
    p.mouse.move(cb['x'] + 40, cb['y'] + 60, steps=5)
    p.wait_for_timeout(400)
    check('moving into the card keeps it', p.locator(CARD).count() == 1)
    p.mouse.move(cb['x'] + cb['width'] + 200, cb['y'] + cb['height'] + 150)
    p.wait_for_timeout(500)
    check('leaving it hides it', p.locator(CARD).count() == 0)

    show(p, '.h-editor .h-wikilink[data-target="Nowhere yet"]')
    p.wait_for_timeout(800)
    check('a link to a missing note has no preview', p.locator(CARD).count() == 0)

    show(p, LINK)
    p.wait_for_selector(CARD)
    p.keyboard.press('Escape')
    check('Escape hides it', p.locator(CARD).count() == 0)

    show(p, LINK)
    p.wait_for_selector(CARD)
    p.locator(f'{CARD} button', has_text='Open').click()
    p.wait_for_function("__hatch.state.activePath === 'Cabin trip.md'")
    check('Open goes to the note', p.locator(CARD).count() == 0)

    if SHOTS:
        p.evaluate("__hatch.toggleDark(); __hatch.open('Plans.md')")
        p.wait_for_selector(LINK)
        p.wait_for_timeout(800)
        show(p, LINK)
        p.wait_for_selector(CARD)
        p.wait_for_timeout(300)
        cb = p.locator(CARD).bounding_box()
        p.screenshot(path=f'{SHOTS}/link-preview-dark.png', clip={'x': max(0, cb['x'] - 40), 'y': max(0, cb['y'] - 50), 'width': 460, 'height': 380})

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
