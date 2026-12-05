"""The Site panel: the open note as a page of the vault's site, beside it, updating as you write.

Proves the tab shows only for notes the site publishes, the page matches the
note, an edit shows up without a reload, the reader keeps their place in the
page when it updates, and a link in the page opens that note.

Usage: python3 scripts/e2e-site-page.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

PANEL = 'site-page:site'
FRONT = '.h-site-page-frame[data-front]'

def front_text(p, selector):
    try:
        return p.frame_locator(FRONT).locator(selector).first.text_content(timeout=3000) or ''
    except Exception as e:
        return f'ERR {e}'

def tab_shown(p):
    return p.evaluate("() => !!document.querySelector('.h-rightpanel [aria-label=\"Site\"], .h-rightpanel button[aria-label^=\"Site\"]')")

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # No site yet: no tab, even on a note in the folder
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_timeout(400)
    p.evaluate(f"__hatch.togglePanel('{PANEL}')"); p.wait_for_timeout(300)
    check('no tab before the vault has a site', not tab_shown(p))

    # A docs site that publishes Projects
    p.evaluate("__hatch.state.vault.write('.hatch/site.json', JSON.stringify({ title: 'Cabin', kind: 'docs', folders: ['Projects'] }))")
    p.wait_for_timeout(500)
    check('the tab shows for a published note', tab_shown(p))
    if p.evaluate('__hatch.state.panel') != PANEL: p.evaluate(f"__hatch.togglePanel('{PANEL}')")
    p.wait_for_selector(FRONT, timeout=5000)
    p.wait_for_timeout(1500)
    check('shows the note as a site page', front_text(p, 'h1') == 'Cabin build', front_text(p, 'h1'))
    check('names the page address', p.locator('.h-site-page-address').text_content() == '/cabin/', p.locator('.h-site-page-address').text_content())

    # An edit shows up in the page, without the panel reloading
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' plan')
    ok = False
    for _ in range(30):
        if front_text(p, 'h1') == 'Cabin build plan': ok = True; break
        p.wait_for_timeout(200)
    check('an edit shows in the page', ok, front_text(p, 'h1'))

    # The reader keeps their place when the page updates. A long note, so the page scrolls
    p.evaluate("__hatch.state.vault.write('Projects/Long.md', '# Long page\\n\\n' + Array.from({ length: 60 }, (_, i) => `Paragraph ${i} about the cabin.`).join('\\n\\n'))")
    p.evaluate("__hatch.open('Projects/Long.md')"); p.wait_for_timeout(1800)
    frame = p.frame_locator(FRONT)
    frame.locator('body').hover()
    p.mouse.wheel(0, 900); p.wait_for_timeout(500)
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' two')
    ok = False
    for _ in range(30):
        if front_text(p, 'h1') == 'Long page two': ok = True; break
        p.wait_for_timeout(200)
    check('the long page updates', ok, front_text(p, 'h1'))
    # The page's own scroll position, read from inside the frame
    y = p.frame_locator(FRONT).locator('body').evaluate('() => scrollY')
    check('keeps the reader’s place after an update', y > 300, y)

    # Only the panel's frame in front is offered to assistive tech
    hidden = p.evaluate("() => [...document.querySelectorAll('.h-site-page-frame')].filter((f) => !f.hasAttribute('data-front')).every((f) => f.getAttribute('aria-hidden') === 'true' && f.tabIndex === -1)")
    check('the frame behind is hidden from the keyboard and screen readers', hidden)

    # A link in the page opens that note
    p.evaluate("__hatch.state.vault.write('Projects/Cabin.md', '# Cabin build\\n\\nSee [[Solar sizing]].')")
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_timeout(1800)
    p.frame_locator(FRONT).locator('.prose a, article a', has_text='Solar sizing').first.click()
    p.wait_for_timeout(600)
    check('a link in the page opens that note', p.evaluate('__hatch.state.activePath') == 'Projects/Solar sizing.md', p.evaluate('__hatch.state.activePath'))

    # A link to a heading lands on that heading
    p.evaluate("__hatch.state.vault.write('Projects/Solar sizing.md', '# Solar sizing\\n\\nPanels.\\n\\n## Battery bank\\n\\nTwo batteries.')")
    p.evaluate("__hatch.state.vault.write('Projects/Cabin.md', '# Cabin build\\n\\nSee [[Solar sizing#Battery bank]].')")
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_timeout(1800)
    p.frame_locator(FRONT).locator('a[href*="#battery-bank"]').first.click()
    p.wait_for_timeout(600)
    check('a link to a heading opens the note at it', p.evaluate('__hatch.state.activePath') == 'Projects/Solar sizing.md' and p.url.endswith('#battery-bank'), [p.evaluate('__hatch.state.activePath'), p.url])

    # A note the site doesn't publish has no tab
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(500)
    check('no tab for a note the site leaves out', not tab_shown(p))

    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
