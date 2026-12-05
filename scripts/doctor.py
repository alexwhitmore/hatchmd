"""Look at one screen of the app the way a reviewer would, and say what's wrong with it.

For agents (and people) who changed some UI and want to see it before pushing.
Opens each route on a desktop and a phone, in light and dark, saves a
screenshot of each, and reports what a person would notice:

- page errors and console errors
- buttons, links and fields with no accessible name
- text cut off (wider than its box, with no ellipsis)
- the page scrolling sideways on a phone
- things to press smaller than 44px on a phone

Each finding names the element, and with the dev server (pnpm dev) also the
file and line that drew it (data-src, see hatchSource in packages/app/vite.ts).
Exits 1 when something was found.

Usage: python3 scripts/doctor.py <url> [route ...] [--out <folder>] [--json] [--welcome]
  route   an address after a #, like '#/Welcome' or '#/settings/editor' (the app moves it into the path; default: the start note)
  --out   where screenshots go (default: .doctor/)
  --json  one JSON object per finding instead of text
  --welcome  show the start screen a new vault opens with (it covers the note)
"""
import json, os, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

args = sys.argv[1:]
if not args or args[0].startswith('-'):
    print(__doc__); sys.exit(2)
url = args.pop(0).rstrip('/')
out = '.doctor'
as_json = '--json' in args
welcome = '--welcome' in args
if '--out' in args:
    i = args.index('--out'); out = args[i + 1]; del args[i:i + 2]
routes = [a for a in args if not a.startswith('--')] or ['']
os.makedirs(out, exist_ok=True)

SIZES = {'desktop': {'width': 1440, 'height': 900}, 'phone': {'width': 390, 'height': 844}}

# Everything is measured in the page: one pass over what's visible
SCAN = """(phone) => {
  const found = []
  const where = (el) => {
    const src = el.closest('[data-src]')?.dataset.src ?? null
    const name = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40)
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''
    return { element: el.tagName.toLowerCase() + cls, text: name, src }
  }
  const shown = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05
  }
  const controls = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=menuitem], [role=tab], [role=checkbox], [role=switch]')].filter(shown)
  for (const el of controls) {
    const label = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.getAttribute('title') || (el.labels && el.labels.length) || el.getAttribute('placeholder') || el.textContent.trim()
    if (!label) found.push({ problem: 'has no accessible name', ...where(el) })
    if (phone) {
      // The area a finger can press: the box, the label around it, and a ::before or ::after
      // that widens the hit area (how 34-touch.css does it). Same measure as responsive-check.py
      const s = getComputedStyle(el), r = el.getBoundingClientRect(), tag = el.tagName.toLowerCase()
      const inText = tag === 'a' && s.display.startsWith('inline') && el.closest('p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6, footer, .h-editor, .h-setting-desc, .h-hint, .h-kit-note')
      if (inText || el.closest('.h-canvas-node')) continue
      let box = { l: r.left, r: r.right, t: r.top, b: r.bottom }
      const grow = (b) => { box = { l: Math.min(box.l, b.left), r: Math.max(box.r, b.right), t: Math.min(box.t, b.top), b: Math.max(box.b, b.bottom) } }
      const lab = (tag === 'input' || tag === 'select' || el.matches('[role=switch], [role=checkbox], [role=radio]')) && el.closest('label')
      if (lab) grow(lab.getBoundingClientRect())
      for (const pe of ['::before', '::after']) {
        const ps = getComputedStyle(el, pe), n = (x) => parseFloat(x) || 0
        if (ps.content === 'none' || ps.position !== 'absolute' || s.position === 'static' || s.overflowX !== 'visible') continue
        grow({ left: r.left + n(s.borderLeftWidth) + n(ps.left), top: r.top + n(s.borderTopWidth) + n(ps.top), right: r.right - n(s.borderRightWidth) - n(ps.right), bottom: r.bottom - n(s.borderBottomWidth) - n(ps.bottom) })
      }
      const w = box.r - box.l, h = box.b - box.t
      if (w < 43.5 || h < 43.5) found.push({ problem: `takes a press on ${Math.round(w)}x${Math.round(h)}px, under 44px`, ...where(el) })
    }
  }
  for (const el of document.querySelectorAll('body *')) {
    if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue
    if (!shown(el) || el.closest('.h-editor, pre, code, [contenteditable], .h-last-frame')) continue
    const s = getComputedStyle(el)
    if (s.overflowX === 'auto' || s.overflowX === 'scroll' || s.textOverflow === 'ellipsis') continue
    if (el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible') found.push({ problem: 'cuts its text off', ...where(el) })
  }
  if (phone && document.documentElement.scrollWidth > innerWidth + 1) found.push({ problem: `the page scrolls sideways (${document.documentElement.scrollWidth}px wide)`, element: 'html', text: '', src: null })
  return found
}"""

findings = []
with sync_playwright() as pw:
    b = launch(pw)
    for route in routes:
        for size, viewport in SIZES.items():
            for scheme in ('light', 'dark'):
                ctx = b.new_context(viewport=viewport, color_scheme=scheme, is_mobile=size == 'phone', has_touch=size == 'phone')
                p = ctx.new_page()
                errors = []
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.on('console', lambda m: m.type == 'error' and errors.append(m.text))
                sep = '&' if '?' in url else '?'
                # A test vault, with the sidebar cards a person would see (and the start screen with --welcome)
                p.goto(f'{url}/{sep}e2e&cards{"&welcome" if welcome else ""}{route}')
                p.wait_for_selector('.h-app', timeout=30000)
                # Settled: nothing loading, nothing still fetched, and the frame after that drawn
                p.wait_for_load_state('networkidle', timeout=30000)
                p.wait_for_function("!document.querySelector('.h-loading, .h-spinner, .h-wait')", timeout=30000)
                p.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
                shot = os.path.join(out, f"{(route.strip('#/') or 'start').replace('/', '_')}-{size}-{scheme}.png")
                p.screenshot(path=shot)
                where = {'route': route or '/', 'size': size, 'scheme': scheme, 'screenshot': shot}
                for e in errors:
                    findings.append({**where, 'problem': 'page error', 'text': e[:200], 'element': '', 'src': None})
                # Light and dark share their layout: only the first pass reports it
                if scheme == 'light':
                    for f in p.evaluate(SCAN, size == 'phone'):
                        findings.append({**where, **f})
                ctx.close()
    b.close()

# The same element on every screen is one problem
seen, unique = set(), []
for f in findings:
    key = (f['problem'], f['element'], f['text'], f['src'], f['size'])
    if key not in seen:
        seen.add(key); unique.append(f)

if as_json:
    for f in unique: print(json.dumps(f))
else:
    for f in unique:
        at = f" ({f['src']})" if f['src'] else ''
        print(f"{f['size']:7} {f['route']}: {f['element']} \"{f['text']}\" {f['problem']}{at}")
    print(f"\n{len(unique)} found. Screenshots in {out}/" if unique else f"\nNothing found. Screenshots in {out}/")
sys.exit(1 if unique else 0)
