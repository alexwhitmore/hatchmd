"""Make a theme in the studio and save it.

Usage: python3 scripts/e2e-theme-studio.py <url> [screenshot-dir]
"""
import json, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('themes')"); p.get_by_role('button', name='Make a theme').click()
    p.wait_for_selector('.h-studio')
    p.get_by_label('Name').fill('Moss')
    p.get_by_role('radio', name='Dark').click()
    p.get_by_label('Background', exact=True).fill('#1a1f1a')
    p.get_by_label('Text', exact=True).fill('#5a625a')   # too dim on purpose
    p.get_by_label('Accent', exact=True).fill('#9ccc65')
    p.get_by_label('Accent', exact=True).fill('#9cc')    # half-typed value must not break anything
    p.get_by_label('Accent', exact=True).fill('#9ccc65')
    p.wait_for_timeout(200)
    status = p.inner_text('.h-studio-check')
    check('dim text gets fixed and says so', 'too dim' in status, status)
    p.get_by_role('switch', name='Try it on the whole app').click(); p.wait_for_timeout(200)
    check('try it applies to the app', p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--h-bg').trim()") == '#1a1f1a')
    if SHOTS: p.screenshot(path=f'{SHOTS}/20-theme-studio.png')
    p.get_by_role('button', name='Save theme').click(); p.wait_for_timeout(600)
    raw = p.evaluate("__hatch.state.vault.fs.readText('.hatch/themes/moss.json')")
    data = json.loads(raw)
    check('saved as a theme file', data['tokens']['accent'] == '#9ccc65' and data['appearance'] == 'dark', raw)
    check('saved theme is active', p.evaluate('__hatch.state.themePref') == 'moss')
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
