"""No focus ring is cut off by the box it sits in.

A box that scrolls or hides overflow clips everything that sticks out of it, and the focus
ring (--h-focus-ring) reaches 6px past its control. So a control that sits fully inside such
a box can still have its ring sliced off at the box's edge: the right panel's scrolling tab
strip did that on touch screens.

Gives every focusable control in the app's chrome (top bar, sidebar, right panel with each of
its tabs open) keyboard focus, on a desktop, a touch tablet and a phone, in light and dark,
and fails when a control lies inside every box that clips it but its ring does not. The window's
own edge doesn't count, and neither does the direction a box scrolls in (a control half scrolled
out of view is meant to be cut).

Usage: python3 scripts/e2e-ring-clip.py <url> [screenshot-dir]
"""
import os
import sys

from hatch_browser import launch
from playwright.sync_api import sync_playwright

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:900]}]'))
    if not ok: failures.append(name)

# For each control: focus it as the keyboard would, work out how far its ring reaches (the
# outward box-shadow of the control or its ::before/::after, or its outline), then compare that
# with every ancestor that clips. A control that is itself partly outside a clipping box (scrolled
# away) is skipped: only a ring cut off round a control you can fully see counts.
SWEEP = r'''(scope) => {
  const px = (v) => parseFloat(v) || 0
  const spread = (v) => {
    if (!v || v === 'none') return 0
    let m = 0
    for (const s of v.split(/,(?![^(]*\))/)) {
      if (/inset/.test(s)) continue
      const n = s.replace(/(rgba?|color-mix|oklch|hsla?)\([^)]*\)/g, '').match(/-?[\d.]+px/g) || []
      if (n.length >= 4) m = Math.max(m, px(n[3]) + Math.max(Math.abs(px(n[0])), Math.abs(px(n[1]))))
    }
    return m
  }
  const reach = (el) => {
    const r = el.getBoundingClientRect()
    let box = null
    const grow = (b, s) => { if (s <= 0) return; const g = { top: b.top - s, bottom: b.bottom + s, left: b.left - s, right: b.right + s }
      box = box ? { top: Math.min(box.top, g.top), bottom: Math.max(box.bottom, g.bottom), left: Math.min(box.left, g.left), right: Math.max(box.right, g.right) } : g }
    const cs = getComputedStyle(el)
    grow(r, spread(cs.boxShadow))
    if (cs.outlineStyle !== 'none') grow(r, px(cs.outlineWidth) + px(cs.outlineOffset))
    for (const pseudo of ['::before', '::after']) {
      const a = getComputedStyle(el, pseudo)
      if (a.content === 'none' || a.position !== 'absolute') continue
      const b = { top: r.top + px(a.top), bottom: r.bottom - px(a.bottom), left: r.left + px(a.left), right: r.right - px(a.right) }
      grow(b, spread(a.boxShadow))
    }
    return box
  }
  const clips = (el) => {
    const out = []
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (!(s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.contain.includes('paint'))) continue
      // The app's own frame is the window: the screen edge, where safe areas and the browser's bar give room
      const b = e.getBoundingClientRect()
      if (b.left <= 0.5 && b.top <= 0.5 && b.right >= innerWidth - 0.5 && b.bottom >= innerHeight - 0.5) continue
      out.push(e)
    }
    return out
  }
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.title || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
  const cut = []
  let seen = 0
  const els = [...document.querySelectorAll(scope)].flatMap((root) => [...root.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role=tab]')])
  for (const el of els) {
    const r = el.getBoundingClientRect()
    if (r.width < 4 || r.height < 4 || el.closest('[inert], [aria-hidden=true]') || getComputedStyle(el).visibility === 'hidden') continue
    el.focus({ preventScroll: true })
    if (document.activeElement !== el || !el.matches(':focus-visible')) continue
    const ring = reach(el)
    if (!ring) continue
    seen++
    for (const c of clips(el)) {
      const b = c.getBoundingClientRect()
      // the clip edge is the padding box: inside the borders
      const cs = getComputedStyle(c)
      const edge = { top: b.top + px(cs.borderTopWidth), bottom: b.bottom - px(cs.borderBottomWidth), left: b.left + px(cs.borderLeftWidth), right: b.right - px(cs.borderRightWidth) }
      const whole = r.top >= edge.top - 0.5 && r.bottom <= edge.bottom + 0.5 && r.left >= edge.left - 0.5 && r.right <= edge.right + 0.5
      if (!whole) break
      // Along the way a box scrolls, a control half scrolled away is cut on purpose: only the other axis counts
      const sx = c.scrollWidth > c.clientWidth + 1, sy = c.scrollHeight > c.clientHeight + 1
      const over = Math.max(sy ? 0 : edge.top - ring.top, sy ? 0 : ring.bottom - edge.bottom, sx ? 0 : edge.left - ring.left, sx ? 0 : ring.right - edge.right)
      if (over > 0.5) { cut.push(`${name(el)} cut ${Math.round(over)}px by .${c.classList[0] || c.tagName}`); break }
    }
  }
  document.activeElement && document.activeElement.blur()
  return { seen, cut }
}'''

SCOPE = '.h-topbar, .h-sidebar, .h-rightpanel'

def panels(p):
    return p.locator('.h-rightpanel-tab').count()

def sweep(p, label, shots):
    p.keyboard.press('Shift')
    n = panels(p)
    check(f'{label}: the right panel has its tabs', n >= 3, n)
    total, cut = 0, []
    for i in range(n):
        tab = p.locator('.h-rightpanel-tab').nth(i)
        tab.click(); p.wait_for_timeout(150)
        p.keyboard.press('Shift')
        out = p.evaluate(SWEEP, SCOPE)
        total += out['seen']
        cut += out['cut']
    check(f'{label}: found focusable controls with a ring', total >= 20, total)
    check(f'{label}: no ring is cut off by the box it sits in', not cut, sorted(set(cut)))
    if SHOTS:
        os.makedirs(SHOTS, exist_ok=True)
        tab = p.locator('.h-rightpanel-tab').last
        p.keyboard.press('Shift'); tab.focus()
        p.locator('.h-rightpanel').screenshot(path=os.path.join(SHOTS, f'{shots}.png'))

def start(p):
    p.goto(URL); p.wait_for_selector('.h-editor')
    p.evaluate("__hatch.openPalette('>attention map')"); p.wait_for_timeout(250); p.keyboard.press('Enter')
    p.wait_for_selector('.h-rightpanel-tab[aria-selected=true]', timeout=8000); p.wait_for_timeout(300)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    sizes = [
        ('desktop', dict(viewport={'width': 1280, 'height': 860})),
        ('tablet', dict(viewport={'width': 1024, 'height': 768}, has_touch=True, is_mobile=True)),
        ('phone', dict(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)),
    ]
    for label, opts in sizes:
        for scheme in ['light', 'dark']:
            ctx = b.new_context(color_scheme=scheme, device_scale_factor=2 if SHOTS else 1, **opts)
            p = ctx.new_page()
            start(p)
            sweep(p, f'{label} {scheme}', f'{label}-{scheme}')
            ctx.close()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nAll passed')
sys.exit(1 if failures else 0)
