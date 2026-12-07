"""The start screen for a new vault: what are you making? Notes, or a site from a kit.

Usage: python3 scripts/e2e-welcome.py <url> [screenshot-dir]
"""
import os, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
URL = BASE + '/?e2e&welcome'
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

FRAMES = """(() => {
  window.__frames = []
  const tick = () => {
    const ready = !!document.querySelector('#root .h-editor h1')
    if (ready) __frames.push(!!document.querySelector('dialog.h-welcome[open]'))
    if (__frames.length < 40) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})()"""

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    dark = 'dark' if os.environ.get('DARK') else 'light'
    errors = []
    def fresh(width=1360, height=900, init=None):
        ctx = b.new_context(viewport={'width': width, 'height': height}, device_scale_factor=2, color_scheme=dark)
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        if init: p.add_init_script(init)
        return ctx, p

    # Test runs that don't ask for it never see it, and a later plain load doesn't either
    ctx, p = fresh()
    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)
    check('test runs get no start screen unless they ask', p.locator('.h-welcome').count() == 0)
    p.goto(BASE + '/?nosw'); p.wait_for_selector('#root .h-editor h1'); p.wait_for_timeout(600)
    check('a vault made by a test run asks nothing later', p.locator('.h-welcome').count() == 0)
    ctx.close()

    # A new vault: the start screen is there in the first frame the app is, never after it
    ctx, p = fresh(init=FRAMES)
    p.goto(URL); p.wait_for_selector('dialog.h-welcome[open]')
    frames = p.evaluate('window.__frames')
    check('the start screen is in the first frame of the app', bool(frames) and all(frames), frames)
    dialog = p.locator('dialog.h-welcome')
    check('it asks what you are making', dialog.get_by_role('heading', name='What are you making?').is_visible())
    cards = dialog.locator('.h-welcome-grid button')
    check('notes, a ready setup and the four site kits', cards.all_inner_texts() and [t.split('\n')[0] for t in cards.all_inner_texts()] == ['Notes', 'A ready setup', 'Blog', 'Newsletter', 'Portfolio', 'Docs'], cards.all_inner_texts())
    check('focus starts inside it', p.evaluate("document.activeElement.closest('dialog.h-welcome') !== null"))
    p.wait_for_timeout(400)
    if SHOTS: p.screenshot(path=f'{SHOTS}/welcome-{dark}.png')
    before = p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()")

    p.reload(); p.wait_for_selector('dialog.h-welcome[open]')
    check('a reload asks again until it is answered', True)

    # Pick a kit: name it, or go back
    dialog.locator('[data-kit=blog]').click()
    field = dialog.get_by_label('Title')
    check('a kit asks for its title', dialog.get_by_role('heading', name='Name your blog').is_visible() and field.input_value() == 'My blog', field.input_value())
    check('the title field has focus', p.evaluate("document.activeElement.matches('dialog.h-welcome input')"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/welcome-title-{dark}.png')
    p.keyboard.press('Escape')
    check('escape goes back a step, not away', dialog.get_by_role('heading', name='What are you making?').is_visible())
    check('focus returns to the kit picked', p.evaluate("document.activeElement.dataset.kit") == 'blog')
    p.keyboard.press('Enter')
    field.fill('Field notes')
    p.keyboard.press('Enter')
    p.wait_for_selector('dialog.h-welcome', state='detached')
    check('the blog opens at its home page', wait_true(p, "__hatch.state.activePath === 'Blog/index.md'"), p.evaluate('__hatch.state.activePath'))
    check('the home page has its title', wait_true(p, "document.querySelector('.h-editor h1')?.textContent === 'Field notes'"))
    check('the post is there', p.evaluate("__hatch.state.vault.has('Blog/Posts/Hello world.md')"))
    after = p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()")
    check('no other note changed', [n for n in after if not n.startswith('Blog/')] == before, after)
    check('no toast covers the sidebar: the blog shows itself', p.locator('.h-toast').count() == 0, p.locator('.h-toast').all_inner_texts())
    if SHOTS: p.screenshot(path=f'{SHOTS}/welcome-done-{dark}.png')
    p.evaluate("__hatch.openSettings('publish')")
    p.wait_for_selector('.h-publish-folders')
    p.wait_for_timeout(300)
    check('publish is set up for the blog', p.get_by_role('radio', name='Blog').is_checked() and p.locator('.h-publish-folders label', has_text='Blog').locator('input').is_checked())
    check('publish offers no kits once there is a site', p.locator('.h-publish-kits').count() == 0)
    p.evaluate("__hatch.closeSettings()")
    p.reload(); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(600)
    check('answered, it does not come back', p.locator('.h-welcome').count() == 0)
    ctx.close()

    # Notes: nothing is added, the welcome note stays
    ctx, p = fresh()
    p.goto(URL); p.wait_for_selector('dialog.h-welcome[open]')
    before = p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()")
    p.locator('dialog.h-welcome [data-kit=notes]').click()
    p.wait_for_selector('dialog.h-welcome', state='detached')
    check('notes keeps the welcome note open', p.evaluate("__hatch.state.activePath") == 'Welcome.md')
    check('notes adds nothing', p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()") == before)
    p.reload(); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(600)
    check('notes is an answer too', p.locator('.h-welcome').count() == 0)
    ctx.close()

    # Escape on the first step closes it for good
    ctx, p = fresh()
    p.goto(URL); p.wait_for_selector('dialog.h-welcome[open]')
    p.keyboard.press('Escape')
    p.wait_for_selector('dialog.h-welcome', state='detached')
    p.reload(); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(600)
    check('closing it is an answer', p.locator('.h-welcome').count() == 0)
    ctx.close()

    # Phone: fits the screen, every card reachable
    ctx, p = fresh(width=375, height=667)
    p.goto(URL); p.wait_for_selector('dialog.h-welcome[open]')
    box = p.locator('dialog.h-welcome').bounding_box()
    check('fits a phone screen', box['x'] >= 0 and box['x'] + box['width'] <= 375 and box['y'] >= 0 and box['y'] + box['height'] <= 667, box)
    check('nothing scrolls sideways', p.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    p.wait_for_timeout(400)
    if SHOTS: p.screenshot(path=f'{SHOTS}/welcome-phone-{dark}.png')
    last = p.locator('dialog.h-welcome [data-kit=docs]')
    last.scroll_into_view_if_needed()
    check('the last card can be reached', last.is_visible())
    ctx.close()

    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'{len(failures)} failed'); sys.exit(1)
print('all passed')
