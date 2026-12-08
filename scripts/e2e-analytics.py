"""Count visits to a published site and read them in Publish.

Needs the server on :8787 with HATCH_SITES_HOST=sites.localhost:8787 and an
app build pointed at it.
Usage: python3 scripts/e2e-analytics.py <url> [screenshot-dir]
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

stamp = int(time.time())
slug = f'stats-{stamp}'
# Headless Chrome says so in its user agent, and bots aren't counted: visitors look like people
PERSON = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, color_scheme='dark' if os.environ.get('DARK') else 'light')
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.signUp('Alex', 'stats{stamp}@example.com', 'correct horse battery')"); p.wait_for_timeout(500)
    form_note = '# Contact\n\n```form\ntitle: Get in touch\nfolder: Leads\nfields:\n  - Name*\n```\n'
    p.evaluate(f"__hatch.state.vault.write('Projects/Contact.md', {json.dumps(form_note)})")
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Stats notes')
    p.locator('.h-publish-folders label', has_text='Projects').locator('input').check()
    p.get_by_label('Address').fill(slug)
    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)
    section = p.locator('#h-publish-stats')
    section.locator('.h-stats-totals').wait_for()
    check('a new site starts at zero', section.locator('.h-stats-totals dd').first.inner_text() == '0', section.inner_text())

    site = f'http://{slug}.sites.localhost:8787/'
    for i in range(3):
        v = b.new_context(user_agent=PERSON).new_page()
        v.goto(site, referer='https://news.example.org/') if i == 0 else v.goto(site)
        if i == 0:
            v.locator('a[href*="cabin"]:visible').first.click(); v.wait_for_load_state()
        v.context.close()
    bot = b.new_context().new_page(); bot.goto(site); bot.context.close()
    # Someone opens the contact page and sends its form
    v = b.new_context(user_agent=PERSON).new_page()
    v.goto(site + 'contact/'); v.get_by_label('Name').fill('Sam'); v.get_by_role('button', name='Send').click(); v.wait_for_load_state()
    v.context.close()

    # Switching ranges loads the numbers again
    section.get_by_role('radio', name='7 days').click()
    p.wait_for_function("document.querySelectorAll('#h-publish-stats .h-stats-totals dd')[1]?.textContent === '5'", timeout=8000)
    text = section.inner_text()
    check('views count every page a person opened', section.locator('.h-stats-totals dd').nth(1).inner_text() == '5', text)
    check('one person counts once a day', section.locator('.h-stats-totals dd').first.inner_text() == '1', text)
    check('top pages list the site’s pages', '/cabin/' in text and section.locator('.h-stats-top').first.locator('li').count() == 3, text)
    row = [c.inner_text() for c in section.locator('.h-stats-forms tbody tr').first.locator('th, td').all()]
    check('forms show views, responses and the share who sent it', row == ['Get in touch', '1', '1', '100%'], row)
    check('referrers show the site people came from', 'news.example.org' in text, text)
    check('bars show visitors per day', section.locator('.h-stats-bar').count() >= 1)
    section.locator('.h-stats-hit').last.hover()
    check('hovering a day says its numbers', '1 visit,' in section.locator('.h-stats-chart-tip').inner_text(), section.locator('.h-stats-chart-tip').inner_text())
    check('a table carries the numbers for screen readers', section.locator('table.sr-only tbody tr').count() == 7)
    if SHOTS:
        section.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/stats.png')

    # The numbers are there at once next time, before the server answers
    p.evaluate("__hatch.closeSettings()"); p.route('**/stats?**', lambda r: (time.sleep(1.5), r.continue_()))
    p.evaluate("__hatch.openSettings('publish')")
    p.locator('#h-publish-stats .h-stats-totals').wait_for(timeout=1000)
    check('reopening shows the last numbers right away', True)
    p.unroute('**/stats?**')

    p.set_viewport_size({'width': 375, 'height': 812}); p.wait_for_timeout(300)
    wide = p.evaluate("(() => { const edge = document.querySelector('.h-publish').getBoundingClientRect().right; return [...document.querySelectorAll('#h-publish-stats *')].filter(e => !e.closest('.sr-only') && e.getBoundingClientRect().right > edge + 1).map(e => e.tagName + '.' + e.className) })()")
    check('nothing sticks out at phone width', not wide, wide)
    if SHOTS:
        section.scroll_into_view_if_needed(); p.screenshot(path=f'{SHOTS}/stats-phone.png')
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'{len(failures)} failed'); sys.exit(1)
print('all passed')
