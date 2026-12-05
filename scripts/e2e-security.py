"""Two-step sign-in and signed-in devices, end to end against a real server.

Turns two-step sign-in on (password, QR code, first code, backup codes), signs out, signs
back in with a code and then with a backup code, changes the password, and checks the
Security rows. Passkeys
need a real authenticator, so their ceremony is covered by the server's unit tests.

Usage: python3 scripts/e2e-security.py <url> [screenshot-dir]
"""
import base64, hashlib, hmac, struct, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

def totp(secret, at=None):
    """The 6-digit code an authenticator app shows (RFC 6238)"""
    key = base64.b32decode(secret.replace(' ', '').upper() + '=' * (-len(secret.replace(' ', '')) % 8))
    h = hmac.new(key, struct.pack('>Q', int((at or time.time()) // 30)), hashlib.sha1).digest()
    o = h[-1] & 0xf
    return f'{(struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1_000_000:06d}'

email = f'twostep{int(time.time() * 1000)}@example.com'
PASSWORD = 'correct horse battery'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    p.evaluate("__hatch.openSettings('account')"); p.wait_for_selector('.h-signin')
    p.get_by_role('button', name='New here? Create an account').click()
    p.get_by_label('Name').fill('Alex')
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill(PASSWORD)
    p.get_by_role('button', name='Create account', exact=True).click()
    panel = p.locator('#set-panel')
    panel.get_by_text('Two-step sign-in').wait_for(timeout=8000)
    check('security section shows once signed in', panel.get_by_role('heading', name='Security').count() == 1)
    check('two-step starts off', 'Off.' in panel.get_by_role('group', name='Two-step sign-in').inner_text())
    panel.get_by_role('group', name='Signed-in devices').get_by_text('Signed in only on this device.').wait_for(timeout=5000)
    check('this device is listed', panel.get_by_text('This device', exact=True).count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/security-off.png')

    # Turn it on
    panel.get_by_role('button', name='Turn on').click()
    dlg = p.locator('.h-security-dialog')
    dlg.get_by_label('Password').fill('wrong password here')
    dlg.get_by_role('button', name='Continue').click()
    dlg.get_by_role('alert').wait_for()
    check('a wrong password says so', 'password' in dlg.get_by_role('alert').inner_text().lower(), dlg.inner_text())
    dlg.get_by_label('Password').fill(PASSWORD)
    dlg.get_by_role('button', name='Continue').click()
    qr = p.get_by_role('img', name='QR code for your authenticator app')
    qr.wait_for()
    p.wait_for_function("document.querySelectorAll('.h-twostep-qr rect').length > 100")
    check('draws a QR code', qr.locator('rect').count() > 100)
    secret = p.locator('.h-twostep-secret code').inner_text()
    check('shows the key to type by hand', len(secret.replace(' ', '')) >= 16, secret)
    if SHOTS: p.screenshot(path=f'{SHOTS}/security-scan.png')
    dlg = p.locator('.h-security-dialog')
    dlg.get_by_label('Code', exact=True).fill('000000' if totp(secret) != '000000' else '111111')
    dlg.get_by_role('button', name='Turn on').click()
    dlg.get_by_role('alert').wait_for()
    check('a wrong code is refused', 'didn’t match' in dlg.get_by_role('alert').inner_text())
    dlg.get_by_label('Code', exact=True).fill(totp(secret))
    dlg.get_by_role('button', name='Turn on').click()
    codes = p.get_by_role('list', name='Backup codes')
    codes.wait_for()
    backup = [c.strip() for c in codes.locator('li').all_inner_texts()]
    check('ten backup codes', len(backup) == 10, backup)
    if SHOTS: p.screenshot(path=f'{SHOTS}/security-codes.png')
    p.locator('.h-security-dialog').get_by_role('button', name='Done').click()
    panel.get_by_text('On. Signing in asks').wait_for(timeout=5000)
    check('two-step shows on', panel.get_by_role('group', name='Backup codes').count() == 1)

    # Sign out and back in: password, then the app's code
    p.evaluate("__hatch.signOut()")
    p.wait_for_selector('.h-signin')
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill(PASSWORD)
    p.get_by_role('button', name='Sign in', exact=True).click()
    p.get_by_role('heading', name='Enter your code').wait_for(timeout=8000)
    check('asks for the code after the password', p.get_by_label('Code', exact=True).is_visible())
    if SHOTS: p.screenshot(path=f'{SHOTS}/security-signin-code.png')
    p.get_by_label('Code', exact=True).fill('000000' if totp(secret) != '000000' else '111111')
    p.get_by_role('button', name='Sign in', exact=True).click()
    p.locator('.h-signin').get_by_role('alert').wait_for()
    check('a wrong sign-in code is refused', 'didn’t work' in p.locator('.h-signin').get_by_role('alert').inner_text())
    p.get_by_label('Code', exact=True).fill(totp(secret))
    p.get_by_role('button', name='Sign in', exact=True).click()
    panel.get_by_text('Two-step sign-in').wait_for(timeout=8000)
    check('signed in with the code', panel.get_by_text(email).count() >= 1)

    # And with a backup code, once
    p.evaluate("__hatch.signOut()"); p.wait_for_selector('.h-signin')
    p.get_by_label('Email').fill(email)
    p.get_by_label('Password').fill(PASSWORD)
    p.get_by_role('button', name='Sign in', exact=True).click()
    p.get_by_role('button', name='Lost your phone? Use a backup code').click()
    p.get_by_label('Backup code').fill(backup[0])
    p.get_by_role('button', name='Sign in', exact=True).click()
    p.wait_for_function("document.querySelector('#set-panel [role=group]') || document.querySelector('.h-signin [role=alert]')", timeout=8000)
    if p.locator('.h-signin [role=alert]').count(): print('  backup code refused:', p.locator('.h-signin [role=alert]').inner_text())
    check('signed in with a backup code', panel.get_by_text(email).count() >= 1)

    # Turn it off again
    panel.get_by_role('button', name='Turn off').click()
    dlg = p.locator('.h-security-dialog')
    dlg.get_by_label('Password').fill(PASSWORD)
    dlg.get_by_role('button', name='Turn off').click()
    panel.get_by_text('Off. Turn it on').wait_for(timeout=5000)
    check('turns off with the password', panel.get_by_role('group', name='Backup codes').count() == 0)

    # Change the password: the current one is checked first
    panel.get_by_role('button', name='Change password').click()
    dlg = p.locator('.h-security-dialog')
    dlg.get_by_label('Current password').fill('wrong password here')
    dlg.get_by_label('New password').fill('a brand new password')
    dlg.get_by_role('button', name='Change password').click()
    dlg.get_by_role('alert').wait_for()
    check('a wrong current password is refused', 'password' in dlg.get_by_role('alert').inner_text().lower(), dlg.inner_text())
    dlg.get_by_label('Current password').fill(PASSWORD)
    dlg.get_by_role('button', name='Change password').click()
    dlg.wait_for(state='detached', timeout=5000)
    check('changes the password', p.get_by_text('Password changed').count() >= 1)

    # Phone width: nothing sideways
    p.set_viewport_size({'width': 375, 'height': 740}); p.wait_for_timeout(200)
    check('no sideways scroll on a phone', p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
