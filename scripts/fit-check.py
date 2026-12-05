"""Everything fits: the desktop app with the sidebar and the right panel at their narrowest.

Opens every panel, every settings tab, the main dialogs and menus, and the ?kit page,
in light and dark, and fails on (see scripts/fit_detect.py):
- a button, tab, badge or menu item whose label wraps onto a second line
- text cut off by its box with no ellipsis
- a control squashed narrower than its own label
- an icon button that fills its row's hover area edge to edge
- page text that starts left of the page's heading, outside its column
- a tooltip or hint too long for one line (it would be cut off or wrap)

scripts/responsive-check.py runs the same checks at phone widths.

Usage: python3 scripts/fit-check.py <url> [shots-dir]
  ONLY=panel,settings   run only states whose name contains one of these
"""
import os, re, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch
from fit_detect import FIT as DETECT

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
ONLY = [s for s in os.environ.get('ONLY', '').split(',') if s]
if SHOTS: os.makedirs(SHOTS, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))

# The realistic vault from the screenshot tour
_src = open(os.path.join(HERE, 'tour.py')).read()
NOTES = {}
exec(_src[_src.index('NOTES = {'):_src.index('def shot(')], {}, NOTES)
NOTES = NOTES['NOTES']

# Wide enough for the desktop layout, with the sidebar and panel both open at their narrowest
W, H = 1180, 760
failures, setup_errors, counts = [], [], {}


def want(name):
    return not ONLY or any(o in name for o in ONLY)


def check(p, name):
    p.wait_for_timeout(200)
    found = p.evaluate(DETECT, {'width': W, 'height': H})
    counts[name] = 1
    for f in found:
        failures.append((name, f['kind'], f['el'], f['detail'] + (f" (x{f['n']})" if f['n'] > 1 else '')))
    if SHOTS and found:
        p.screenshot(path=f'{SHOTS}/fit-{re.sub(r"[^a-z0-9]+", "-", name.lower())}.png')


def reset(p):
    for _ in range(2): p.keyboard.press('Escape')
    p.evaluate("""(() => {
      document.activeElement?.blur?.()
      __hatch.set({ galleryOpen: false, importOpen: false, templatePicker: null, settingsOpen: false, paletteOpen: false })
      for (const t of [...__hatch.state.toasts]) __hatch.dismissToast(t.id)
    })()""")
    p.mouse.move(W / 2, H - 4)
    p.wait_for_timeout(150)


def state(p, name, setup):
    if not want(name): return
    print(f'  {name}', file=sys.stderr, flush=True)
    try:
        setup(p)
        check(p, name)
    except Exception as e:
        setup_errors.append((name, str(e).split('\n')[0][:200]))
    finally:
        try: reset(p)
        except Exception: pass


def narrowest(p):
    # The sidebar and panel at their minimum widths, as dragging them all the way would leave them
    p.evaluate("""(() => {
      document.body.style.setProperty('--h-sidebar-width', '200px')
      document.body.style.setProperty('--h-panel-width', '240px')
    })()""")


def open_(path, wait=None):
    def go(p):
        p.evaluate("(path) => __hatch.open(path)", path)
        if wait: p.wait_for_selector(wait, timeout=10000)
        p.wait_for_timeout(250)
    return go


def run(p, theme):
    t = f' ({theme})'
    note = open_('Q4 planning.md', '.hb-chart')
    state(p, 'note' + t, note)

    # Every panel, at its narrowest
    panels = p.evaluate("__hatch.plugins.panels.all().map((x) => x.pluginId ? x.pluginId + ':' + x.id : x.id)")
    for pid in panels:
        def panel(p, pid=pid):
            note(p)
            if p.evaluate("__hatch.state.panel") != pid: p.evaluate("(id) => __hatch.togglePanel(id)", pid)
            p.wait_for_selector('.h-rightpanel'); narrowest(p); p.wait_for_timeout(700)
        state(p, f'panel: {pid.split(":")[-1]}{t}', panel)
        # A panel's empty state: a note with nothing in it
        def empty(p, pid=pid):
            p.evaluate("__hatch.state.vault.fs.writeText('Empty.md', '# Empty\\n')"); p.evaluate("__hatch.state.vault.syncFromDisk()")
            p.wait_for_timeout(300); open_('Empty.md', '.h-editor h1')(p)
            if p.evaluate("__hatch.state.panel") != pid: p.evaluate("(id) => __hatch.togglePanel(id)", pid)
            p.wait_for_selector('.h-rightpanel'); narrowest(p); p.wait_for_timeout(700)
        state(p, f'panel: {pid.split(":")[-1]}, empty{t}', empty)
    p.evaluate("__hatch.set({ panel: null })")

    # The sidebar, with a row hovered so its buttons show
    def sidebar(p):
        note(p); p.evaluate("__hatch.toggleSidebar(true)"); narrowest(p); p.wait_for_timeout(300)
        p.locator('.h-sidebar [role=treeitem]').nth(1).hover(); p.wait_for_timeout(200)
    state(p, 'sidebar, a row hovered' + t, sidebar)
    def sidebar_menu(p):
        sidebar(p); p.locator('.h-sidebar [role=treeitem]').nth(1).locator('.h-tree-more').click(); p.wait_for_selector('.h-menu:not([hidden])')
    state(p, 'sidebar, row menu' + t, sidebar_menu)
    state(p, 'sidebar: new menu' + t, lambda p: (sidebar(p), p.click('.h-sidebar button[aria-label="New"]'), p.wait_for_timeout(300)))
    state(p, 'menu: note actions' + t, lambda p: (note(p), p.click('button[aria-label="Note actions"]'), p.wait_for_selector('.h-menu:not([hidden])')))
    state(p, 'palette' + t, lambda p: (note(p), p.evaluate("__hatch.openPalette('>')"), p.wait_for_selector('.h-palette-item')))

    # Collections and the canvas
    state(p, 'collection: board' + t, open_('Projects.base', '.h-base-bcard'))
    state(p, 'collection: table' + t, lambda p: (open_('Books.base', '.h-base-tabs')(p), p.click('[role=tab]:has-text("Shelf")'), p.wait_for_selector('.h-base-table')))
    state(p, 'folder board' + t, open_('/board:Projects', '.h-board-title'))
    state(p, 'agent sessions' + t, open_('/sessions:board', '.h-sessions'))
    state(p, 'canvas' + t, open_('Projects/Cabin board.canvas', '.h-canvas-node'))

    # Dialogs
    state(p, 'templates: gallery' + t, lambda p: (note(p), p.evaluate("__hatch.set({ galleryOpen: true })"), p.wait_for_selector('.h-gallery-card')))
    state(p, 'import' + t, lambda p: (note(p), p.evaluate("__hatch.set({ importOpen: true })"), p.wait_for_timeout(400)))

    # Every settings tab, scrolled through
    tabs = p.evaluate("(() => { __hatch.openSettings(); return new Promise((r) => setTimeout(() => { const ids = [...document.querySelectorAll('.h-settings-tab')].map((t) => t.dataset.tab || t.id.replace(/^.*tab-/, '') || t.textContent.trim()); __hatch.closeSettings(); r(ids) }, 300)) })()")
    for tab in tabs:
        def settings(p, tab=tab):
            p.evaluate("(t) => __hatch.openSettings(t)", tab); p.wait_for_selector('.h-settings'); p.wait_for_timeout(500)
            n = p.evaluate("(() => { const b = document.querySelector('.h-settings-body'); return b ? Math.ceil(b.scrollHeight / b.clientHeight) : 1 })()")
            for i in range(1, min(n, 8)):
                check(p, f'settings: {tab}{t}, part {i}')
                p.evaluate(f"document.querySelector('.h-settings-body').scrollTop = {i} * document.querySelector('.h-settings-body').clientHeight * 0.9"); p.wait_for_timeout(120)
        state(p, f'settings: {tab}{t}', settings)


def kit(p, theme):
    name = f'kit ({theme})'
    if not want('kit'): return
    try:
        p.goto(BASE + f'/?kit&theme={theme}'); p.wait_for_selector('.h-kit'); p.wait_for_timeout(500)
        total = p.evaluate("(() => { let el = document.querySelector('.h-kit'); while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; window.__sc = el && el !== document.body ? el : document.scrollingElement; return Math.ceil(window.__sc.scrollHeight / innerHeight) })()")
        for i in range(0, min(total, 40)):
            p.evaluate(f"window.__sc.scrollTop = {i} * innerHeight * 0.9"); p.wait_for_timeout(100)
            check(p, f'{name}, part {i}')
    except Exception as e:
        setup_errors.append((name, str(e).split('\n')[0][:200]))


with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for theme in ['light', 'dark']:
        ctx = b.new_context(viewport={'width': W, 'height': H}, color_scheme=theme)
        p = ctx.new_page()
        p.set_default_timeout(8000)
        p.on('pageerror', lambda e: setup_errors.append(('page error', str(e).split('\n')[0][:300])))
        p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1')
        for path, text in NOTES.items():
            p.evaluate("([path, text]) => __hatch.state.vault.fs.writeText(path, text)", [path, text])
        p.evaluate("__hatch.state.vault.syncFromDisk()"); p.wait_for_timeout(600)
        run(p, theme)
        kit(p, theme)
        ctx.close()
    b.close()

by = {}
for name, kind, el, detail in failures:
    name = re.sub(r', part \d+', '', name)
    by.setdefault((kind, el.split(' "')[0]), []).append((name, detail, el))
for (kind, _), hits in sorted(by.items()):
    where = ', '.join(dict.fromkeys(n for n, _, _ in hits))
    print(f'FAIL [{kind}] {hits[0][2]}: {hits[0][1]} in {where}')
for name, err in setup_errors:
    print(f'FAIL could not open "{name}": {err}')
print(f'{len(counts)} states checked')
if failures or setup_errors:
    print(f'{len(by)} problems, {len(setup_errors)} states not reached: failed')
    sys.exit(1)
print('all passed')
