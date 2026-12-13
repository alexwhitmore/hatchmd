"""The phone app (apps/mobile) as an iPhone shows it: the notch and home bar, a finger, both themes.

The other suites test the web app. The installed phone app has its own layout (42-phone.css: the note
under floating buttons, the sheet from the left, settings pages that slide in), and nothing checked it
until bugs reached a real phone. This builds the phone app and checks it the way those bugs showed:

- Moves stay smooth. Something that slides in (the sidebar, a settings page) never jumps partway at
  once or goes back on itself. The cause both times: focus moved into the sliding part, and the browser
  scrolled a box that hides its overflow to show it. So focus() is watched while anything is moving:
  it must say preventScroll. And no box that hides its overflow is ever scrolled.
- Everything fits (scripts/fit_detect.py) on each screen: a file's ⋯ inside its row, a code block's
  Copy inside a one-line block, the page's icon clear of the floating buttons, and the rest of the kinds.
- A cover shows, under the floating buttons, and the note's menu can change or remove the icon and cover.
- The sidebar's buttons down its right edge (+, each row's ⋯, Settings) stand on one line.

Usage: python3 scripts/e2e-phone-app.py [url] [shot dir]
  The url is the web app's (check.sh passes it) and isn't used: this builds and serves the phone app
  itself, in a second or two. PHONE_URL=http://... tests a phone app already running there instead.
"""
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from playwright.sync_api import sync_playwright
from hatch_browser import launch
from fit_detect import FIT

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)


def serve():
    """Build the phone app and serve it. Returns (url, stop)"""
    if os.environ.get('PHONE_URL'): return os.environ['PHONE_URL'].rstrip('/'), lambda: None
    out = tempfile.mkdtemp(prefix='hatch-phone-')
    app = os.path.join(ROOT, 'apps', 'mobile')
    subprocess.run(['npx', 'vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], cwd=app, check=True)
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    proc = subprocess.Popen(['npx', 'vite', 'preview', '--bypass-lock', '--outDir', out, '--port', str(port), '--strictPort'], cwd=app, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    url = f'http://localhost:{port}'
    for _ in range(80):
        try:
            urllib.request.urlopen(url, timeout=1)
            break
        except Exception:
            time.sleep(0.25)
    return url, lambda: (os.killpg(proc.pid, 15), subprocess.run(['rm', '-rf', out]))


# focus() while something on the page is moving must not scroll: record every call that would
WATCH = '''(() => {
  window.__focusScrolls = []
  const focus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = function (opts) {
    if (!(opts && opts.preventScroll)) {
      const moving = document.getAnimations().some((a) => a.playState === 'running' && a.effect && a.effect.target instanceof Element && a.effect.target.contains(this) && /transform|translate|left|top/.test(a.transitionProperty || (a.effect.getKeyframes ? JSON.stringify(a.effect.getKeyframes()) : '')))
      if (moving) window.__focusScrolls.push((this.className || this.tagName).toString().slice(0, 60))
    }
    return focus.call(this, opts)
  }
})()'''

# Each frame for a while: where the watched parts are, and any box that hides its overflow but got scrolled
RECORD = '''([sel, ms]) => new Promise((done) => {
  const frames = [], scrolled = new Set(), t0 = performance.now()
  const tick = () => {
    const row = {}
    for (const s of sel) { const el = document.querySelector(s); if (el) { const r = el.getBoundingClientRect(); row[s] = [r.left, r.top] } }
    frames.push(row)
    for (const el of document.querySelectorAll('.h-app *, .h-settings, .h-settings *')) {
      if (!el.scrollLeft && !el.scrollTop) continue
      const s = getComputedStyle(el)
      const hides = (v) => v === 'hidden' || v === 'clip'
      if ((el.scrollLeft && hides(s.overflowX)) || (el.scrollTop && hides(s.overflowY))) scrolled.add((el.className || el.tagName).toString().slice(0, 50) + ` (${el.scrollLeft}, ${el.scrollTop})`)
    }
    if (performance.now() - t0 < ms) requestAnimationFrame(tick)
    else done({ frames, scrolled: [...scrolled] })
  }
  requestAnimationFrame(tick)
})'''


def steady_move(p, name, start, watch, ms=900):
    """Run start() while recording; every watched part moves one way only, and no hidden box scrolls"""
    p.evaluate('window.__focusScrolls = []')
    rec = p.evaluate_handle(RECORD, [watch, ms])
    start()
    got = rec.json_value()
    check(f'{name}: no box that hides its overflow gets scrolled', not got['scrolled'], ', '.join(got['scrolled']))
    focus = p.evaluate('window.__focusScrolls')
    check(f'{name}: focus moves into a sliding part without scrolling it', not focus, ', '.join(focus))
    for s in watch:
        for axis in (0, 1):
            xs = [f[s][axis] for f in got['frames'] if s in f]
            steps = [b - a for a, b in zip(xs, xs[1:]) if abs(b - a) > 1]
            back = [st for st in steps if steps and (st > 0) != (steps[0] > 0)]
            check(f'{name}: {s} moves one way', not back, f'{"xy"[axis]} went {[round(x) for x in xs[:14]]}')


def no_tap_ring(p, name):
    """Whatever a tap moved focus to draws no ring, even where WebKit counts that focus as visible (forced here)"""
    cdp = p.context.new_cdp_session(p)
    doc = cdp.send('DOM.getDocument', {'depth': 0})
    node = cdp.send('DOM.querySelector', {'nodeId': doc['root']['nodeId'], 'selector': ':focus'})['nodeId']
    if not node: return check(name + ': something takes focus', False, 'nothing has focus')
    cdp.send('CSS.enable')
    look = "() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.boxShadow.replace(/,? ?(rgba?|color)\\([^)]*\\) 0px 0px 0px 0px/g, '')] }"
    cdp.send('CSS.forcePseudoState', {'nodeId': node, 'forcedPseudoClasses': ['focus']})
    calm = p.evaluate(look)
    cdp.send('CSS.forcePseudoState', {'nodeId': node, 'forcedPseudoClasses': ['focus', 'focus-visible']})
    ring = p.evaluate(look)
    cdp.send('CSS.forcePseudoState', {'nodeId': node, 'forcedPseudoClasses': []})
    what = p.evaluate("() => (document.activeElement.className || document.activeElement.tagName).toString().slice(0, 40)")
    # A ring is an outline or an extra box-shadow (buttons draw theirs as --h-focus-ring); one with no size draws nothing
    check(name + ': no focus ring after a tap', ring[0] == 'none' and ring[1] == calm[1], f'{what}: {ring} vs {calm}')


def fit(p, name, kinds=None):
    found = [f for f in p.evaluate(FIT, {'width': 390, 'height': 844}) if not kinds or f['kind'] in kinds]
    check(f'{name}: everything fits', not found, '; '.join(f"{f['kind']}: {f['el']} {f['detail']}" for f in found[:4]))


def shot(p, name):
    if SHOTS: p.screenshot(path=os.path.join(SHOTS, f'phone-app-{name}.png'))


def run(b, url, scheme):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=1, color_scheme=scheme)
    ctx.add_init_script(WATCH)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    # An iPhone's notch and home bar
    ctx.new_cdp_session(p).send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': 59, 'right': 0, 'bottom': 34, 'left': 0}})
    p.goto(url + '/?e2e')
    p.wait_for_selector('.h-app.is-mobile .h-editor', timeout=20000)
    p.wait_for_timeout(800)
    t = f'[{scheme}] '
    path = p.evaluate('() => __hatch.state.activePath')

    # A page icon stands clear of the buttons floating over the note
    p.evaluate("(path) => __hatch.setNoteIcon(path, '⏰')", path)
    p.wait_for_selector('.h-page-icon', state='attached')
    p.wait_for_timeout(300)
    fit(p, t + 'a note with an icon')
    shot(p, f'{scheme}-icon')

    # A cover shows, from the top of the screen, under the buttons. The note's menu can change or remove it
    p.evaluate("(path) => __hatch.setNoteProperty(path, 'cover', 'gradient:dusk')", path)
    p.wait_for_selector('.h-cover', state='attached')
    p.wait_for_timeout(300)
    cover = p.evaluate("() => { const r = document.querySelector('.h-cover').getBoundingClientRect(); const fade = getComputedStyle(document.querySelector('.h-main > .h-topbar'), '::before').opacity; return { top: r.top, height: r.height, fade } }")
    check(t + 'a cover shows from the top of the screen', cover['top'] <= 0 and cover['height'] >= 150, str(cover))
    check(t + 'no fade over a cover at the top of the note', cover['fade'] == '0', str(cover))
    fit(p, t + 'a note with a cover')
    shot(p, f'{scheme}-cover')
    p.locator('.h-topbar [aria-label="Note actions"]').tap()
    items = p.locator('[role=menu]:not([hidden]) [role=menuitem]').all_inner_texts()
    check(t + 'the note menu changes and removes the icon and cover', all(any(x in i for i in items) for x in ['Change icon', 'Change cover', 'Remove cover']), str(items[:6]))
    change = p.get_by_role('menuitem', name='Change icon')
    if change.count(): change.click()
    check(t + 'Change icon opens the icon picker, with Remove', p.locator('[role=dialog]:visible').filter(has_text='Remove').count() > 0)
    p.keyboard.press('Escape')
    p.wait_for_timeout(200)

    # A one-line code block holds its Copy button
    p.evaluate('''() => { const v = __hatch.editor.view; const end = v.state.doc.content.size; v.dispatch(v.state.tr.insert(end, v.state.schema.nodes.code_block.create({ language: 'js' }, v.state.schema.text('const budget = land + shell + solar')))) }''')
    pre = p.locator('.h-editor pre').last
    pre.scroll_into_view_if_needed()
    p.wait_for_timeout(300)
    fit(p, t + 'a one-line code block', ['spills'])
    shot(p, f'{scheme}-code')
    p.locator('.h-scroll').first.evaluate('e => e.scrollTop = 0')

    # The sidebar slides in smoothly, and its rows hold their ⋯ buttons
    steady_move(p, t + 'opening the sidebar', lambda: p.locator('.h-topbar .h-sidebar-toggle').tap(), ['.h-sidebar', '.h-tree'])
    fit(p, t + 'the sidebar')
    # The row that took focus as the sheet opened shows no ring until a key is pressed (WebKit counts that focus as visible)
    no_tap_ring(p, t + 'the row the sheet focused')
    # The foot reads like the rows: their color and size, its icon and words in their columns
    foot = p.evaluate('''() => { const a = (s) => document.querySelector(s).getBoundingClientRect().left, c = (s) => { const x = getComputedStyle(document.querySelector(s)); return x.color + x.fontSize + x.fontWeight }
      return [a('.h-tree-row.note svg'), a('.h-sidebar-foot .h-account-icon'), a('.h-tree-row.note .h-tree-label'), a('.h-sidebar-foot .h-account-label'), c('.h-tree-row.note:not([aria-current])'), c('.h-sidebar-foot .h-account-btn')] }''')
    check(t + 'the sidebar foot lines up with the rows and has their color', abs(foot[0] - foot[1]) <= 1 and abs(foot[2] - foot[3]) <= 1 and foot[4] == foot[5], str(foot))
    row = p.locator('.h-tree-row[aria-current="page"], .h-tree-row.active').first
    row.locator('.h-tree-more').tap()
    p.wait_for_selector('[role=menu]:not([hidden])')
    fit(p, t + 'a file\'s ⋯ menu', ['spills', 'tight-nested'])
    items = p.locator('[role=menu]:not([hidden]) [role=menuitem]').all_inner_texts()
    check(t + 'the open note\'s menu has no Open and no keys a phone lacks', not any(i.startswith('Open') or 'F2' in i or 'Del\n' in i or i.endswith('Del') for i in items), str(items))
    shot(p, f'{scheme}-tree-menu')
    p.keyboard.press('Escape')
    p.wait_for_timeout(200)
    # Sites, from the sheet's corner, stays inside the sheet
    if p.locator('.h-sidebar .h-sites-btn').count():
        p.locator('.h-sidebar .h-sites-btn').tap()
        p.wait_for_selector('.h-popover.h-sites')
        p.wait_for_timeout(300)
        p.wait_for_selector('.h-sites .h-btn', timeout=10000)
        p.wait_for_timeout(300)
        no_tap_ring(p, t + 'what Sites focused')
        edges = p.evaluate("() => [document.querySelector('.h-popover.h-sites').getBoundingClientRect().right, document.querySelector('.h-sidebar').getBoundingClientRect().right]")
        check(t + 'Sites from the sheet stays inside the sheet', edges[0] <= edges[1], str(edges))
        p.keyboard.press('Escape')
        p.wait_for_timeout(300)
    else: check(t + 'the sheet has its Sites button', False)
    # The buttons down the sheet's right edge (the top's +, each row's ⋯, Settings in the foot) stand on one line
    mids = p.evaluate("() => ['.h-sidebar-top .h-tree-add', '.h-tree-row .h-tree-more', '.h-sidebar-foot .h-icon-btn'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.round(r.left + r.width / 2) })")
    check(t + 'the sidebar\'s right-hand buttons line up', max(mids) - min(mids) <= 1, str(mids))
    shot(p, f'{scheme}-sidebar')

    # Settings: each page slides in whole, without a jump or a misshapen first frame
    steady_move(p, t + 'opening settings', lambda: p.locator('.h-sidebar-foot [aria-label="Settings"]').tap(), ['.h-settings-nav'])
    steady_move(p, t + 'opening Appearance', lambda: p.get_by_role('tab', name='Appearance').tap(), ['.h-settings-page', '.h-settings-nav'])
    fit(p, t + 'Appearance')
    check(t + 'one theme card says it is in use', p.locator('.h-theme-card:is([aria-checked=true], [data-current])').count() == 1)
    shot(p, f'{scheme}-appearance')
    steady_move(p, t + 'back to the settings list', lambda: p.locator('.h-settings-back').tap(), ['.h-settings-page', '.h-settings-nav'])
    check(t + 'no page errors', not errors, '; '.join(errors[:3]))
    ctx.close()


url, stop = serve()
try:
    with sync_playwright() as pw:
        b = launch(pw)
        for scheme in ('light', 'dark'):
            run(b, url, scheme)
        b.close()
finally:
    stop()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
