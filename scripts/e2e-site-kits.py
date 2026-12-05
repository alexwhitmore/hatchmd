"""Start a site from a kit in Publish: example notes in a new folder, ready to build.

Usage: python3 scripts/e2e-site-kits.py <url> [screenshot-dir]
"""
import io, sys, time, zipfile, os
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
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

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2, accept_downloads=True, color_scheme='dark' if os.environ.get('DARK') else 'light')
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    before = p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()")
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    kits = p.locator('.h-publish-kits')
    kits.wait_for()
    check('a vault with no site asks what you are making', kits.locator('button').count() == 4)
    if SHOTS: p.screenshot(path=f'{SHOTS}/kits.png')

    kits.get_by_role('button', name='Newsletter').click()
    p.locator('.h-publish-status', has_text='Newsletter').wait_for()
    check('the kit goes away once picked', p.locator('.h-publish-kits').count() == 0)
    check('example notes land in a new folder', wait_true(p, "__hatch.state.vault.allNotes().some(n => n.path === 'Newsletter/Issues/First issue.md')"))
    after = p.evaluate("__hatch.state.vault.allNotes().map(n => n.path).sort()")
    check('no other note changed', [n for n in after if not n.startswith('Newsletter/')] == before, after)
    check('the folder is the one published', p.locator('.h-publish-folders label', has_text='Newsletter').locator('input').is_checked())
    check('the kind is set', p.get_by_role('radio', name='Blog').is_checked())

    with p.expect_download() as dl:
        p.get_by_role('button', name='Download as .zip').click()
    z = zipfile.ZipFile(io.BytesIO(open(dl.value.path(), 'rb').read()))
    names = z.namelist()
    check('the site builds with the examples', 'index.html' in names and any('first-issue' in n for n in names) and 'feed.xml' in names, names)

    # Reopening: the vault has a site now, so no kits
    p.evaluate("__hatch.closeSettings()"); p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish-folders')
    p.wait_for_timeout(300)
    check('kits only show for a vault with no site', p.locator('.h-publish-kits').count() == 0)
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'{len(failures)} failed'); sys.exit(1)
print('all passed')
