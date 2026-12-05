"""Settings, Privacy: a switch for each thing Hatch sends on its own, crash reports off until turned on.

Usage: python3 scripts/e2e-privacy.py <url> [screenshot dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(BASE + '/?e2e#/settings/privacy')
    p.wait_for_selector('.h-privacy')
    text = p.locator('.h-privacy').inner_text()
    check('it says Hatch collects no usage data', 'Hatch collects no usage data or analytics' in text)
    crash = p.locator('.h-privacy [role="switch"][aria-label="Send crash reports"]')
    check('crash reports are off until turned on', crash.get_attribute('aria-checked') == 'false')
    check('it says what a report holds, and what it never holds', 'Never your notes' in text)
    check('the web app has no update check to show', p.locator('[aria-label="Check for updates"]').count() == 0)
    crash.click()
    check('turning them on is kept for the next start', p.evaluate("localStorage.getItem('hatch:privacy:crashReports')") == 'true')
    if SHOTS: p.screenshot(path=f'{SHOTS}/privacy-light.png')
    crash.click()
    check('and off again', p.evaluate("localStorage.getItem('hatch:privacy:crashReports')") == 'false')
    traces = p.locator('.h-privacy [role="switch"][aria-label="Send performance traces"]')
    if traces.count():
        check('performance traces are off until turned on', traces.get_attribute('aria-checked') == 'false')
        traces.click()
        check('turning traces on is kept on this device', p.evaluate("localStorage.getItem('hatch:privacy:traces')") == 'true')
        traces.click()
    else:
        check('no traces switch without an account server', 'performance traces' not in text)
    check('Privacy is in the settings list', p.locator('.h-settings-nav [role="tab"]', has_text='Privacy').count() == 1)
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nall passed')
