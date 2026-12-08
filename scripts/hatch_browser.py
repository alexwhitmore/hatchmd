"""
The browser every browser suite uses: `b = launch(pw)` in place of
`pw.chromium.launch(...)`. Keyword arguments pass through.

Which Chrome: $HATCH_CHROME if set, else an installed Google Chrome (Linux or
macOS), else the Chromium that scripts/setup-browser-tests.sh downloaded into
.venv/browsers.

On a Mac the suites still test the Windows and Linux shortcuts they were
written for: every page reports Linux (user agent and platform), unless
the suite emulates a device with its own user agent, so the app's Mod key is
Control, matching the Control+ presses in the suites. Keys whose editing Chrome
leaves to macOS (Home, Page Up, Control+A, Control+Z in a field, Shift+F10) are sent with
the editing Linux would do. Mac shortcuts are covered by the unit tests.
"""
import os
import re
import sys

# The Chromium scripts/setup-browser-tests.sh downloads when there's no Chrome. Set before Playwright starts
_LOCAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.venv', 'browsers')
if os.path.isdir(_LOCAL) and 'PLAYWRIGHT_BROWSERS_PATH' not in os.environ:
    os.environ['PLAYWRIGHT_BROWSERS_PATH'] = os.path.abspath(_LOCAL)

CHROMES = ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
LINUX = "Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux x86_64' })"


def chrome():
    if os.environ.get('HATCH_CHROME'):
        return os.environ['HATCH_CHROME']
    return next((c for c in CHROMES if os.path.exists(c)), None)


# Keys whose editing Chrome on a Mac leaves to the system: these send the same key
# event as on Linux, with the Linux editing command that Chrome would run there
LINUX_KEYS = {
    'Control+a': ('KeyA', 'a', 65, 2, 'selectAll'),
    'Home': ('Home', 'Home', 36, 0, 'moveToBeginningOfLine'),
    'End': ('End', 'End', 35, 0, 'moveToEndOfLine'),
    'Shift+Home': ('Home', 'Home', 36, 8, 'moveToBeginningOfLineAndModifySelection'),
    'Shift+End': ('End', 'End', 35, 8, 'moveToEndOfLineAndModifySelection'),
    'Control+Home': ('Home', 'Home', 36, 2, 'moveToBeginningOfDocument'),
    'Control+End': ('End', 'End', 35, 2, 'moveToEndOfDocument'),
    'Control+z': ('KeyZ', 'z', 90, 2, 'undo'),
    'Control+Shift+z': ('KeyZ', 'Z', 90, 10, 'redo'),
    'PageUp': ('PageUp', 'PageUp', 33, 0, 'movePageUp'),
    'PageDown': ('PageDown', 'PageDown', 34, 0, 'movePageDown'),
    'Control+y': ('KeyY', 'y', 89, 2, 'redo'),
}
# Keys that open a context menu on Linux and Windows, but not on a Mac
MENU_KEYS = {'Shift+F10', 'ContextMenu'}
MENU = """() => { const el = document.activeElement || document.body; const r = el.getBoundingClientRect()
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })) }"""


def _quietly(close):
    try:
        close()
    except Exception:  # The browser may be closing it already
        pass


def _linux_keyboard(page):
    if getattr(page, '_hatch_linux_keys', False):
        return
    page._hatch_linux_keys = True
    cdp = page.context.new_cdp_session(page)
    press = page.keyboard.press

    def linux_press(key, **kw):
        # The page says Linux, so the app's Mod key is Control (Playwright on a Mac would send Meta)
        key = key.replace('ControlOrMeta', 'Control')
        if key in LINUX_KEYS:
            code, name, vk, mods, command = LINUX_KEYS[key]
            event = {'modifiers': mods, 'windowsVirtualKeyCode': vk, 'code': code, 'key': name}
            cdp.send('Input.dispatchKeyEvent', {'type': 'rawKeyDown', 'commands': [command], **event})
            cdp.send('Input.dispatchKeyEvent', {'type': 'keyUp', **event})
            if kw.get('delay'):
                page.wait_for_timeout(kw['delay'])
            return
        press(key, **kw)
        if key in MENU_KEYS:
            page.evaluate(MENU)

    page.keyboard.press = linux_press


# A function is sent to the page as it is. A bare expression, Playwright turns into a
# function inside the page with eval, which the app's Content-Security-Policy (no
# 'unsafe-eval') refuses, so a wait that isn't true on its first check fails with an
# EvalError. Every suite's wait_for_function gets the expression wrapped in an arrow function
_FUNCTION = re.compile(r'^\s*(async\s+)?(function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)')


def _as_function(expression):
    if isinstance(expression, str) and not _FUNCTION.match(expression):
        return f'() => ({expression})'
    return expression


def _csp_safe_waits():
    from playwright.sync_api import Frame, Page
    for cls in (Page, Frame):
        if getattr(cls, '_hatch_csp_safe', False):
            continue
        wait = cls.wait_for_function

        def wait_for_function(self, expression, *a, _wait=wait, **kw):
            return _wait(self, _as_function(expression), *a, **kw)

        cls.wait_for_function = wait_for_function
        cls._hatch_csp_safe = True


def launch(pw, **kw):
    _csp_safe_waits()
    kw.setdefault('args', ['--no-sandbox'])
    b = pw.chromium.launch(executable_path=chrome(), **kw)
    # HATCH_MAC_KEYS=1 does the same elsewhere, to try this part off a Mac
    if sys.platform == 'darwin' or os.environ.get('HATCH_MAC_KEYS') == '1':
        new_context = b.new_context
        # The app reads the user agent and the editor reads navigator.platform: both say
        # Linux. The rest of the user agent stays as it is (HeadlessChrome reads as a bot)
        probe = new_context()
        mac_ua = probe.new_page().evaluate('navigator.userAgent')
        probe.close()
        linux_ua = re.sub(r'\([^)]*Mac[^)]*\)', '(X11; Linux x86_64)', mac_ua, count=1)

        def linux_context(*a, **k):
            if not k.get('user_agent'):
                k['user_agent'] = linux_ua
            ctx = new_context(*a, **k)
            ctx.add_init_script(LINUX)
            new_page = ctx.new_page

            def linux_keys_page():
                page = new_page()
                _linux_keyboard(page)
                return page

            ctx.new_page = linux_keys_page
            # Pages the app opens itself (popups)
            ctx.on('page', _linux_keyboard)
            return ctx

        def linux_page(*a, **k):
            # A page from the browser owns its context, so it closes with the page
            ctx = linux_context(*a, **k)
            page = ctx.new_page()
            page.on('close', lambda _: _quietly(ctx.close))
            return page

        b.new_context = linux_context
        b.new_page = linux_page
    return b


def choose(field, option, exact=True):
    """Pick `option` in a Hatch Select (components/Select.tsx): press the box, then the option in its list"""
    field.click()
    field.page.get_by_role('listbox').get_by_role('option', name=option, exact=exact).click()
