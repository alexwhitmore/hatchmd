"""A reload holds still: from the first frame that shows anything, every frame shows the same screen.

Usage: python3 scripts/e2e-steady.py <url>

Reloads each key screen (a note, each side panel (chat and graph among them), the sidebar closed, dark theme,
a note scrolled down, a 2,000-block note, a phone) and records every animation
frame. Each frame notes where the key pieces of text sit and how wide they draw,
from the last frame's copy first and then the live app. Any change after the
first frame fails: text that moves, resizes, or draws in a stand-in font for a
frame (a font is narrower or wider than the real one), something that shows and
goes, a layout shift in the live app, or a font the browser remade.
"""
import json, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:600]}]'))
    if not ok: failures.append(name)

# What a frame shows: each key piece's box and the drawn width of its text, read from
# the last frame's copy while it's visible and from the live app after. Keys are the
# same in both, so the hand-over is compared too
PROBE = """(() => {
  const PIECES = [
    ['title', '.h-topbar-title', 1], ['tree', '.h-sidebar .h-tree-row', 8], ['block', '.ProseMirror > *', 10],
    ['status', '.h-statusbar', 1], ['tabs', '.h-rightpanel-tabs', 1], ['panel', '.h-rightpanel-body > *', 6],
  ]
  const r = (n) => Math.round(n)
  const range = document.createRange()
  const frame = () => {
    const cover = document.querySelector('.h-last-frame')
    if (cover && getComputedStyle(cover).visibility !== 'visible') return null
    const from = cover ?? document.getElementById('root')
    if (!from || !from.querySelector('.h-app')) return null
    const out = {}
    for (const [key, sel, max] of PIECES) {
      // The first few on screen
      const els = []
      for (const el of from.querySelectorAll(sel)) {
        const b = el.getBoundingClientRect()
        if (b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth && b.width) els.push([el, b])
        if (els.length === max) break
      }
      els.forEach(([el, b], i) => {
        range.selectNodeContents(el)
        const t = range.getBoundingClientRect()
        out[key + i] = [r(b.left), r(b.top), r(b.width), r(b.height), r(t.width * 4) / 4]
      })
    }
    return out
  }
  window.__steady = { frames: [], remade: [], shifts: [], coverGone: null }
  const seen = new WeakSet()
  let first = true, last = null
  const tick = () => {
    let made = 0
    for (const f of document.fonts) if (!seen.has(f)) { seen.add(f); made++ }
    if (made && !first) __steady.remade.push(Math.round(performance.now()))
    if (document.fonts.size) first = false
    if (__steady.coverGone === null && document.getElementById('root')?.querySelector('.h-app') && !document.querySelector('.h-last-frame')) __steady.coverGone = Math.round(performance.now())
    const f = frame()
    const s = f && JSON.stringify(f)
    if (s !== last && (s || last)) { __steady.frames.push([Math.round(performance.now()), f]); last = s }
    if (performance.now() < 3000) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput && e.value > 0) __steady.shifts.push([Math.round(e.startTime), Math.round(e.value * 1e4) / 1e4, e.sources?.map((x) => x.node?.className ?? x.node?.nodeName).join(' ')])
  }).observe({ type: 'layout-shift', buffered: true })
})()"""

def diff(a, b):
    """The pieces that differ between two frames, for the failure message"""
    a, b = a or {}, b or {}
    return {k: [a.get(k), b.get(k)] for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)}

def plain(url):
    """The same address without the test flag, so a reload shows the last frame"""
    from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
    u = urlsplit(url)
    q = urlencode([(k, v) for k, v in parse_qsl(u.query, keep_blank_values=True) if k != 'e2e'])
    return urlunsplit((u.scheme, u.netloc, u.path, q, u.fragment))

def steady(p, name, setup, after=None):
    """Set a screen up in the test app, open it plainly (then wait for after[0] and run after[1] there), then reload it and read every frame"""
    # Settled first: the app reopens the last note as it starts, which would undo the setup
    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(800)
    p.evaluate(setup); p.wait_for_timeout(900)
    p.goto(plain(p.url)); p.wait_for_selector('#root .h-app .h-editor h1'); p.wait_for_timeout(1200)
    if after: p.wait_for_function(after[0]); p.evaluate(after[1]); p.wait_for_timeout(600)
    p.reload(); p.wait_for_timeout(3200)
    s = p.evaluate('window.__steady')
    shown = [f for _, f in s['frames']]
    check(f'{name}: a reload shows one screen from the first frame on', len(shown) == 1 and shown[0], [len(shown), diff(*shown[:2]) if len(shown) > 1 else shown, [t for t, _ in s['frames']]])
    # Shifts under the last frame happen out of sight: only the ones after it's gone count
    shifts = [x for x in s['shifts'] if s['coverGone'] is None or x[0] >= s['coverGone']]
    check(f'{name}: no layout shift once the live app shows', not shifts, shifts)
    check(f'{name}: no font remade while starting', not s['remade'], s['remade'])

BIG = "\\n\\n".join(['# Big note'] + [('## Section %d' % i) if i % 50 == 0 else ('Paragraph %d with **bold** text, a [[Welcome|link]], some `code` and #tags.' % i) for i in range(2000)])
LONG = "\\n\\n".join(['# Long note'] + ['Line %d of a note long enough to scroll.' % i for i in range(120)])

SCREENS = [
    ('a note', "__hatch.open('Welcome.md')"),
    ('outline open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'outline:outline' && __hatch.togglePanel('outline:outline')"),
    ('comments open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'comments:comments' && __hatch.togglePanel('comments:comments')"),
    ('history open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'history:history' && __hatch.togglePanel('history:history')"),
    ('backlinks open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'backlinks:backlinks' && __hatch.togglePanel('backlinks:backlinks')"),
    # These two panels' code loads after the app (deferred.ts): open on reload, it's in before the last frame goes
    ('chat open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'ai:chat' && __hatch.togglePanel('ai:chat')"),
    ('graph open', "__hatch.open('Welcome.md'); __hatch.state.panel !== 'graph:graph' && __hatch.togglePanel('graph:graph')"),
    ('sidebar closed', "__hatch.state.panel && __hatch.togglePanel(__hatch.state.panel); __hatch.open('Welcome.md'); __hatch.toggleSidebar(false)"),
    ('dark theme', "__hatch.toggleSidebar(true); __hatch.setTheme('hatch-dark'); __hatch.open('Welcome.md')"),
    ('a note scrolled down', f"""(async () => {{ __hatch.setTheme('hatch-light'); await __hatch.state.vault.write('Long.md', "{LONG}\\n"); __hatch.open('Long.md') }})()""",
      ("document.querySelector('#root .ProseMirror > :nth-child(60)')", "document.querySelector('#root .ProseMirror > :nth-child(60)').scrollIntoView({ block: 'start' })")),
    ('a 2,000-block note', f"""(async () => {{ await __hatch.state.vault.write('Big.md', "{BIG}\\n"); __hatch.open('Big.md') }})()"""),
]

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    ctx.add_init_script(PROBE)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    for name, setup, *after in SCREENS:
        steady(p, name, setup, *after)
    check('no page errors', not errors, errors)

    phone = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    phone.add_init_script(PROBE)
    steady(phone.new_page(), 'a phone', "__hatch.open('Welcome.md')")
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
