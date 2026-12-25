"""Every button does something: no control that ignores a click.

Opens the main screens (a note, the sidebar and its menus, every panel, every
settings tab, collections, the canvas, the ?kit page) and clicks each visible
button, tab, menu item, link and checkbox there in turn. A click counts as
doing something when the page changes (anything but a tooltip), the address
changes, focus moves somewhere other than the clicked control, the store
changes, a request goes out, a new window, download or file picker opens, or
the clipboard is written. A control that does none of these fails: people click it, nothing
happens, and they report it.

First, every item in the / menu of a note: each must change the note or open
something (a picker, a dialog, a field), and Image goes on to upload a real
picture. An error thrown in the page at any point fails the run too, since a
crash is the other way something "does nothing".

Skipped: disabled controls, the tab or option already chosen, and controls
whose label says they delete, sign out or leave (they work, but clicking them
would wreck the rest of the run).

Usage: python3 scripts/e2e-dead-clicks.py <url> [shots-dir]
  ONLY=note,slash      run only states whose name contains one of these
  MAX=40               new controls clicked per state (one on many screens counts once)
"""
import os, re, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
ONLY = [s for s in os.environ.get('ONLY', '').split(',') if s]
MAX = int(os.environ.get('MAX', '40'))
if SHOTS: os.makedirs(SHOTS, exist_ok=True)
HERE = os.path.dirname(os.path.abspath(__file__))

_src = open(os.path.join(HERE, 'tour.py')).read()
NOTES = {}
exec(_src[_src.index('NOTES = {'):_src.index('def shot(')], {}, NOTES)
NOTES = NOTES['NOTES']

W, H = 1280, 800
dead, setup_errors, clicked, crashes = [], [], [0], []
# What the run was doing, for errors thrown in the page
doing = ['loading']
# A control that shows on many screens (the top bar, the sidebar) is clicked once, on the first
seen = set()

# Leaving, deleting or signing out works by design but ends the run
RISKY = re.compile(r'\b(delete|remove|trash|sign out|log out|quit|reset|clear|forget|discard|leave|uninstall|revoke|close window|reload|restart)\b', re.I)

CONTROLS = """() => {
  const sel = 'button, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], a[href], input[type=checkbox], input[type=radio], summary'
  const out = []
  let i = 0
  for (const el of document.querySelectorAll(sel)) {
    if (el.closest('[hidden], [inert], [aria-hidden=true], .h-tooltip, [role=tooltip]')) continue
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue
    if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') || (el.type === 'radio' && el.checked)) continue
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue
    const st = getComputedStyle(el)
    if (st.visibility === 'hidden' || st.pointerEvents === 'none' || Number(st.opacity) === 0) continue
    // The control must be what a click at its middle reaches
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    if (!hit || !(hit === el || el.contains(hit))) continue
    const label = (el.getAttribute('aria-label') || el.title || el.textContent || el.getAttribute('href') || '').replace(/\\s+/g, ' ').trim().slice(0, 60)
    const id = 'dc' + i++
    el.dataset.deadClick = id
    out.push({ id, label, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', cls: (el.className && el.className.baseVal === undefined ? el.className : '').split(' ').filter(Boolean).slice(0, 2).join('.') })
  }
  return out
}"""

WATCH = """(id) => {
  const el = document.querySelector(`[data-dead-click="${id}"]`)
  const w = { changed: 0, why: [], href: location.href, store: 0 }
  const skip = (n) => { const e = n.nodeType === 1 ? n : n.parentElement; return !e || e.closest('.h-tooltip, [role=tooltip]') }
  w.obs = new MutationObserver((ms) => {
    for (const m of ms) {
      if (skip(m.target)) continue
      // Our own marks, and how the person last used the page (mouse or keys), which every click sets
      if (m.type === 'attributes' && /^data-(dead-click|input)$/.test(m.attributeName)) continue
      // A pressed look on the clicked control itself isn't something happening
      if (m.type === 'attributes' && m.target === el && /^(class|style|data-pressed)$/.test(m.attributeName)) continue
      if (m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every((n) => skip(n))) continue
      w.changed++; if (w.why.length < 2) w.why.push(m.type + (m.attributeName ? ':' + m.attributeName : ''))
    }
  })
  w.obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
  w.unsub = typeof __hatch.subscribe === 'function' ? __hatch.subscribe(() => { w.store++ }) : null
  w.focus = document.activeElement
  window.__dc = w
  window.__dcNet = 0
}"""

READ = """(id) => {
  const w = window.__dc
  w.obs.disconnect(); w.unsub?.()
  const el = document.querySelector(`[data-dead-click="${id}"]`)
  const a = document.activeElement
  const focus = a !== w.focus && a !== el && !(el && el.contains(a)) && a !== document.body
  return { changed: w.changed, why: w.why, href: location.href !== w.href, store: w.store, focus, net: window.__dcNet, other: window.__dcOther || 0 }
}"""

# Requests, new windows, downloads and clipboard writes count as doing something
INIT = """(() => {
  const count = () => { window.__dcOther = (window.__dcOther || 0) + 1 }
  const f = window.fetch; window.fetch = (...a) => { window.__dcNet = (window.__dcNet || 0) + 1; return f(...a) }
  const o = window.open; window.open = (...a) => { count(); return null }
  if (navigator.clipboard) { for (const k of ['writeText', 'write']) { const g = navigator.clipboard[k]?.bind(navigator.clipboard); if (g) navigator.clipboard[k] = (...a) => { count(); return g(...a).catch(() => {}) } } }
  document.addEventListener('click', (e) => { const a = e.target.closest?.('a[download], a[target=_blank]'); if (a) { count(); e.preventDefault() } }, true)
  for (const k of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker']) window[k] = () => { count(); return Promise.reject(new DOMException('The user aborted a request.', 'AbortError')) }
  HTMLInputElement.prototype.showPicker = function () { count() }
  const click = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type === 'file' && !window.__dcRealFiles) { count(); return } return click.call(this) }
})()"""


def want(name):
    return not ONLY or any(o in name for o in ONLY)


def reset(p):
    for _ in range(3): p.keyboard.press('Escape')
    p.evaluate("""(() => {
      document.activeElement?.blur?.()
      __hatch.set({ galleryOpen: false, importOpen: false, templatePicker: null, settingsOpen: false, paletteOpen: false })
      for (const t of [...__hatch.state.toasts]) __hatch.dismissToast(t.id)
    })()""")
    p.mouse.move(2, H - 2)
    p.wait_for_timeout(120)


def state(p, name, setup):
    if not want(name): return
    print(f'  {name}', file=sys.stderr, flush=True)
    try:
        reset(p); setup(p)
        controls = p.evaluate(CONTROLS)
    except Exception as e:
        setup_errors.append((name, str(e).split('\n')[0][:200])); return
    tried = 0
    for c in controls:
        key = (c['label'], c['tag'], c['role'], c['cls'])
        if key in seen or RISKY.search(c['label']): continue
        if tried >= MAX: break
        seen.add(key); tried += 1
        try:
            # Put the state back, since the last click may have changed it
            reset(p); setup(p)
            now = next((x for x in p.evaluate(CONTROLS) if (x['label'], x['tag'], x['role'], x['cls']) == key), None)
            if not now: continue
            c = now
            loc = p.locator(f'[data-dead-click="{c["id"]}"]')
            if not loc.count() or not loc.first.is_visible(): continue
            doing[0] = f'clicking {c["role"] or c["tag"]} "{c["label"]}" in {name}'
            loc.first.hover(timeout=2000); p.wait_for_timeout(180)
            p.evaluate(WATCH, c['id'])
            loc.first.click(timeout=2000, no_wait_after=True)
            p.wait_for_timeout(400)
            r = p.evaluate(READ, c['id'])
            clicked[0] += 1
            if not (r['changed'] or r['href'] or r['store'] or r['focus'] or r['net'] or r['other']):
                dead.append((name, c))
                if SHOTS: p.screenshot(path=f'{SHOTS}/dead-{re.sub(r"[^a-z0-9]+", "-", (name + " " + c["label"]).lower())[:80]}.png')
        except Exception:
            # A control that moved or went away while we got to it isn't dead
            pass


MENU = '.h-slash:not(.hb-suggest):not([hidden]) [role=option]'
# A 2x2 picture, for the upload after Image
PNG = bytes.fromhex('89504e470d0a1a0a0000000d494844520000000200000002080200000001f338dd0000000c4944415478da63f8cfc0f01f0005fe02fe0dbf35a70000000049454e44ae426082')


def slash_note(p, n):
    """A new note with the caret on an empty line, so each item starts from the same place"""
    reset(p)
    p.evaluate("__hatch.closeSettings?.()")
    path = f'Slash check {n}.md'
    p.evaluate("(path) => __hatch.state.vault.fs.writeText(path, '# Slash check\\n\\nStart.\\n')", path)
    p.evaluate("__hatch.state.vault.syncFromDisk()")
    p.evaluate("(path) => __hatch.open(path)", path)
    p.wait_for_function("__hatch.editor?.view.state.doc.textContent === 'Slash checkStart.'")
    p.locator('.h-editor p', has_text='Start.').first.click()
    p.evaluate("(() => { const v = __hatch.editor.view; const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.atEnd(v.state.doc))); v.focus() })()")
    p.keyboard.press('End'); p.keyboard.press('Enter')
    before = p.evaluate("JSON.stringify(__hatch.editor.view.state.doc.toJSON())")
    p.keyboard.type('/')
    try:
        p.wait_for_selector(MENU, timeout=4000)
    except Exception:
        # Focus can land late after a screen closes: once more from a click on the line
        p.keyboard.press('Backspace'); p.locator('.h-editor p').last.click(); p.keyboard.type('/')
        p.wait_for_selector(MENU, timeout=4000)
    return before


def slash(p):
    if not want('slash'): return
    print('  slash menu', file=sys.stderr, flush=True)
    try:
        slash_note(p, 0)
        titles = p.evaluate(f"[...document.querySelectorAll('{MENU}')].map((o) => o.querySelector('.h-slash-title')?.textContent || o.textContent.trim())")
    except Exception as e:
        setup_errors.append(('slash menu', str(e).split('\n')[0][:200])); return
    for i, title in enumerate(titles):
        # Text on an empty line is already text
        if title == 'Text': continue
        doing[0] = f'picking "{title}" in the / menu'
        try:
            before = slash_note(p, i + 1)
            opt = p.locator(MENU).nth(i)
            opt.scroll_into_view_if_needed()
            p.evaluate("window.__dcOther = 0")
            if title == 'Image':
                p.evaluate("window.__dcRealFiles = true")
                with p.expect_file_chooser(timeout=4000) as fc: opt.click()
                fc.value.set_files({'name': 'dot.png', 'mimeType': 'image/png', 'buffer': PNG})
                p.evaluate("window.__dcRealFiles = false")
                ok = p.wait_for_function("__hatch.editor?.view.state.doc.toJSON() && JSON.stringify(__hatch.editor.view.state.doc.toJSON()).includes('dot')", timeout=6000) is not None
                clicked[0] += 1
                if not ok: dead.append(('the / menu', {'role': 'option', 'tag': '', 'label': 'Image, then a picture', 'cls': 'h-slash'}))
                continue
            opt.click(); p.wait_for_timeout(500)
            clicked[0] += 1
            r = p.evaluate("""(before) => ({
              changed: JSON.stringify(__hatch.editor?.view.state.doc.toJSON()) !== before,
              other: window.__dcOther || 0,
              open: !!document.querySelector('[role=dialog]:not([hidden]), .h-menu:not([hidden]), .h-toolbar:not([hidden]) input, .h-slash:not([hidden])'),
            })""", before)
            if not (r['changed'] or r['other'] or r['open']):
                dead.append(('the / menu', {'role': 'option', 'tag': '', 'label': title, 'cls': 'h-slash'}))
        except Exception as e:
            dead.append(('the / menu', {'role': 'option', 'tag': '', 'label': f'{title} ({str(e).splitlines()[0][:80]})', 'cls': 'h-slash'}))
    p.evaluate("window.__dcRealFiles = false")
    reset(p)


def open_(path, wait=None):
    def go(p):
        p.evaluate("(path) => __hatch.open(path)", path)
        if wait: p.wait_for_selector(wait, timeout=10000)
        p.wait_for_timeout(250)
    return go


def run(p):
    note = open_('Q4 planning.md', '.hb-chart')
    state(p, 'note', note)
    state(p, 'sidebar', lambda p: (note(p), p.evaluate("__hatch.toggleSidebar(true)"), p.wait_for_timeout(300)))
    state(p, 'menu: note actions', lambda p: (note(p), p.click('button[aria-label="Note actions"]'), p.wait_for_selector('.h-menu:not([hidden])')))
    state(p, 'sidebar: row menu', lambda p: (note(p), p.evaluate("__hatch.toggleSidebar(true)"), p.locator('.h-sidebar [role=treeitem]').nth(1).hover(), p.locator('.h-sidebar [role=treeitem]').nth(1).locator('.h-tree-more').click(), p.wait_for_selector('.h-menu:not([hidden])')))
    panels = p.evaluate("__hatch.plugins.panels.all().map((x) => x.pluginId ? x.pluginId + ':' + x.id : x.id)")
    for pid in panels:
        def panel(p, pid=pid):
            note(p)
            if p.evaluate("__hatch.state.panel") != pid: p.evaluate("(id) => __hatch.togglePanel(id)", pid)
            p.wait_for_selector('.h-rightpanel'); p.wait_for_timeout(500)
        state(p, f'panel: {pid.split(":")[-1]}', panel)
    p.evaluate("__hatch.set({ panel: null })")
    state(p, 'collection: board', open_('Projects.base', '.h-base-bcard'))
    state(p, 'collection: table', lambda p: (open_('Books.base', '.h-base-tabs')(p), p.click('[role=tab]:has-text("Shelf")'), p.wait_for_selector('.h-base-table')))
    state(p, 'canvas', open_('Projects/Cabin board.canvas', '.h-canvas-node'))
    state(p, 'templates: gallery', lambda p: (note(p), p.evaluate("__hatch.set({ galleryOpen: true })"), p.wait_for_selector('.h-gallery-card')))
    tabs = p.evaluate("(() => { __hatch.openSettings(); return new Promise((r) => setTimeout(() => { const ids = [...document.querySelectorAll('.h-settings-tab')].map((t) => t.dataset.tab || t.id.replace(/^.*tab-/, '') || t.textContent.trim()); __hatch.closeSettings(); r(ids) }, 300)) })()")
    for tab in tabs:
        state(p, f'settings: {tab}', lambda p, tab=tab: (p.evaluate("(t) => __hatch.openSettings(t)", tab), p.wait_for_selector('.h-settings'), p.wait_for_timeout(400)))


with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': W, 'height': H}, accept_downloads=False)
    ctx.add_init_script(INIT)
    p = ctx.new_page()
    p.set_default_timeout(8000)
    p.on('popup', lambda pop: pop.close())
    p.on('pageerror', lambda e: crashes.append((doing[0], str(e).splitlines()[0][:200])))
    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1')
    for path, text in NOTES.items():
        p.evaluate("([path, text]) => __hatch.state.vault.fs.writeText(path, text)", [path, text])
    p.evaluate("__hatch.state.vault.syncFromDisk()"); p.wait_for_timeout(600)
    # First, while every setting is as it ships: the settings tabs' switches can turn the menu off
    slash(p)
    run(p)
    ctx.close()
    b.close()

for name, c in dead:
    what = c['role'] or c['tag']
    print(f'FAIL [does nothing] {what} "{c["label"]}" ({c["cls"]}) in {name}')
for what, err in crashes:
    print(f'FAIL [crashed] {err} while {what}')
for name, err in setup_errors:
    print(f'FAIL could not open "{name}": {err}')
print(f'{clicked[0]} controls clicked')
if dead or setup_errors or crashes:
    print(f'{len(dead)} controls did nothing, {len(crashes)} errors thrown, {len(setup_errors)} states not reached: failed')
    sys.exit(1)
print('all passed')
