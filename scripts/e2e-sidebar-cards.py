"""Sidebar cards: the first-steps guide after the start screen checks steps off as they're done, folds, hides and comes back, one card at a time.

Usage: python3 scripts/e2e-sidebar-cards.py <url> [screenshot-dir]
"""
import os, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(150)
    return False

COUNT = "document.querySelector('.h-side-card-count')?.textContent"

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    errors = []
    def fresh(width=1360, height=900, scheme='light', **kw):
        ctx = b.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2, color_scheme=scheme, **kw)
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        return ctx, p

    # Test runs that don't ask for cards keep the sidebar as it was
    ctx, p = fresh()
    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(300)
    check('test runs get no card unless they ask', p.locator('.h-side-card').count() == 0)
    ctx.close()

    # A new vault: no card while the start screen asks, the guide once it's answered
    ctx, p = fresh()
    p.goto(BASE + '/?e2e&welcome'); p.wait_for_selector('dialog.h-welcome[open]')
    check('no card behind the start screen', p.locator('.h-side-card').count() == 0)
    p.locator('dialog.h-welcome [data-kit=notes]').click()
    card = p.locator('.h-side-card')
    card.wait_for()
    check('notes start the get started guide', card.get_by_role('heading', name='Get started').is_visible())
    steps = card.locator('.h-side-card-step')
    check('four steps, none done', steps.all_inner_texts() == ['Write a note', 'Search your notes', 'Ask the chat about them', 'Pick a theme'] and p.evaluate(COUNT) == '0 of 4', [steps.all_inner_texts(), p.evaluate(COUNT)])
    check('the card sits above the account row', p.evaluate("document.querySelector('.h-side-card').nextElementSibling?.classList.contains('h-sidebar-foot')"))
    bar = card.get_by_role('progressbar')
    check('progress has a name and a value', bar.get_attribute('aria-label') == 'Get started progress' and bar.get_attribute('aria-valuenow') == '0')

    # Doing a step anywhere checks it off: search from the keyboard
    p.keyboard.press('Control+k'); p.wait_for_selector('.h-palette'); p.keyboard.press('Escape')
    check('searching checks off its step', wait_true(p, f"{COUNT} === '1 of 4'"), p.evaluate(COUNT))
    check('a done step says so to screen readers', card.get_by_role('button', name='Search your notes, done').count() == 1)

    # Pressing a step takes you there
    card.get_by_role('button', name='Pick a theme').click()
    check('a step opens where it is done', wait_true(p, "__hatch.state.settingsOpen && __hatch.state.settingsTab === 'appearance'"))
    p.keyboard.press('Escape')
    wait_true(p, '!__hatch.state.settingsOpen')
    check('and checks it off', wait_true(p, f"{COUNT} === '2 of 4'"), p.evaluate(COUNT))
    card.get_by_role('button', name='Write a note').click()
    check('a new note counts as writing one', wait_true(p, f"{COUNT} === '3 of 4'"), p.evaluate(COUNT))
    if SHOTS: card.screenshot(path=f'{SHOTS}/card-light.png')

    # Fold to the title, and it stays folded
    fold = card.get_by_role('button', name='Get started', exact=True)
    fold.click()
    check('folding hides the steps', steps.count() == 0 and fold.get_attribute('aria-expanded') == 'false')
    p.reload(); p.wait_for_selector('.h-side-card')
    check('fold and progress last a reload', p.locator('.h-side-card-step').count() == 0 and p.evaluate(COUNT) == '3 of 4', p.evaluate(COUNT))
    p.locator('.h-side-card').get_by_role('button', name='Get started', exact=True).click()
    check('unfolding shows the steps again', p.locator('.h-side-card-step').count() == 4)

    # Hide: gone without a toast, and focus stays in the sidebar
    p.locator('.h-side-card').get_by_role('button', name='Hide Get started').click()
    check('hiding takes the card away', wait_true(p, "!document.querySelector('.h-side-card')"))
    check('focus lands on the account row', wait_true(p, "document.activeElement?.classList.contains('h-account-btn')"))
    p.wait_for_timeout(200)
    check('hiding shows no toast', p.locator('.h-toast', has_text='Get started').count() == 0)
    p.reload(); wait_true(p, 'window.__hatch?.state.ready'); p.wait_for_timeout(300)
    check('a hidden card stays hidden', p.locator('.h-side-card').count() == 0)
    p.evaluate("__hatch.openPalette('>Show “Get started”')")
    item = p.locator('.h-palette-item', has_text='Show “Get started” in the sidebar')
    check('search can bring a hidden guide back', item.count() == 1)
    item.first.click()
    check('and does', wait_true(p, "!!document.querySelector('.h-side-card')"))

    # The last step finishes it: it shows done, then goes on the next launch
    p.locator('.h-side-card').get_by_role('button', name='Ask the chat about them').click()
    check('the last step finishes the guide', wait_true(p, f"{COUNT} === 'Done'"), p.evaluate(COUNT))
    p.reload(); wait_true(p, 'window.__hatch?.state.ready'); p.wait_for_timeout(300)
    check('a finished guide is gone next time', p.locator('.h-side-card').count() == 0)
    p.evaluate("__hatch.openPalette('>Show “Get started”')")
    check('and search does not offer it back', p.locator('.h-palette-item', has_text='Show “Get started”').count() == 0)
    ctx.close()

    # A site kit gets the site guide, and its example notes don't count as writing one
    for scheme in ['light', 'dark']:
        ctx, p = fresh(scheme=scheme)
        p.goto(BASE + '/?e2e&welcome'); p.wait_for_selector('dialog.h-welcome[open]')
        p.locator('dialog.h-welcome [data-kit=blog]').click()
        p.locator('dialog.h-welcome').get_by_label('Title').fill('Field notes')
        p.keyboard.press('Enter')
        card = p.locator('.h-side-card')
        card.wait_for()
        check(f'a site kit starts the site guide ({scheme})', card.get_by_role('heading', name='Set up your site').is_visible())
        check(f'the example notes are not your first note ({scheme})', p.evaluate(COUNT) == '0 of 4', p.evaluate(COUNT))
        card.get_by_role('button', name='Set up publishing').click()
        check(f'publishing opens Publish ({scheme})', wait_true(p, "__hatch.state.settingsTab === 'publish'"))
        p.keyboard.press('Escape'); wait_true(p, '!__hatch.state.settingsOpen')
        p.wait_for_timeout(250)
        if SHOTS:
            card.screenshot(path=f'{SHOTS}/card-site-{scheme}.png')
            p.screenshot(path=f'{SHOTS}/sidebar-{scheme}.png')
        ctx.close()

    # A phone: the card is in the sidebar sheet, and nothing sticks out
    ctx, p = fresh(width=390, height=844, has_touch=True, is_mobile=True)
    p.goto(BASE + '/?e2e&welcome'); p.wait_for_selector('dialog.h-welcome[open]')
    p.locator('dialog.h-welcome [data-kit=notes]').click()
    p.wait_for_timeout(300)
    p.evaluate('__hatch.toggleSidebar(true)')
    p.locator('.h-side-card').wait_for()
    p.wait_for_timeout(400)
    over = p.evaluate("""[...document.querySelectorAll('.h-side-card *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className)""")
    check('nothing in the card sticks out on a phone', not over, over)
    short = p.evaluate("""[...document.querySelectorAll('.h-side-card button')].filter(e => { const r = e.getBoundingClientRect(); return r.height < 44 && !e.classList.contains('h-icon-btn') }).map(e => e.textContent)""")
    check('steps take a 44px press on a phone', not short, short)
    if SHOTS: p.screenshot(path=f'{SHOTS}/phone.png')
    ctx.close()

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
