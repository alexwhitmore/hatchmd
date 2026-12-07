"""Tabs show a clear keyboard focus ring that never runs into the line under the open tab.

Arrow keys move focus between tabs (the WAI-ARIA tabs pattern). For every tabs component, in a note
(light and dark, desktop and phone) and on published pages (a blog and a docs site with its
package manager tabs, light and dark, desktop and phone), the focused tab's ring:
  - shows for the keyboard only (:focus-visible), not after a click
  - is drawn in the theme's focus color (--h-focus), at least 2px thick, with 3:1 contrast
    against the tab bar (WCAG 2.2 focus appearance)
  - goes round the label without covering it, and stays inside the tab, so a scrolling or
    masked tab bar can't cut it off
  - ends at least 2px above the line that marks the open tab

Usage: python3 scripts/e2e-focus-ring.py <url> [screenshot-dir]
"""
import json
import os
import re
import subprocess
import sys
import tempfile

from hatch_browser import launch
from playwright.sync_api import sync_playwright

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:800]}]'))
    if not ok: failures.append(name)

NOTE = '''# Install

```tabs
tab: Mac
Use brew.
tab: Linux
Use apt.
tab: Windows
Use winget.
```

````tabs
tab: app.ts
```ts
const a = 1
```
tab: app.js
```js
const a = 1
```
````
'''
# The code box above (a tabs block of only code) and the docs kit's package manager tabs
DOCS = {
    'Docs/index.md': '# Docs\n\nStart here.\n',
    'Docs/Install.md': '# Install\n\n```bash\nnpm install acme\n```\n\n' + NOTE.split('\n', 2)[2],
}

# The focused tab's ring and the open tab's line, in page pixels. The ring is the tab's ::after
# box grown by its box-shadow, or its outline when there's no ::after ring
MEASURE = r'''() => {
  const t = document.activeElement
  if (!t || t.getAttribute('role') !== 'tab') return { error: 'focus is not on a tab', on: t && t.outerHTML.slice(0, 120) }
  const r = t.getBoundingClientRect()
  const a = getComputedStyle(t, '::after')
  const px = (v) => parseFloat(v) || 0
  const parse = (v) => {
    if (!v || v === 'none') return []
    const out = []
    for (const m of v.matchAll(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px(\s+inset)?/g)) out.push({ color: m[1], x: +m[2], y: +m[3], blur: +m[4], spread: +m[5], inset: !!m[6] })
    return out
  }
  const probe = document.createElement('i')
  probe.style.color = 'var(--h-focus)'
  t.appendChild(probe)
  const focus = getComputedStyle(probe).color
  probe.remove()
  let ring = null, color = null, thick = 0
  const layers = a.content !== 'none' ? parse(a.boxShadow).filter((l) => !l.inset) : []
  if (layers.length) {
    const outer = layers.reduce((m, l) => (l.spread > m.spread ? l : m))
    const under = Math.max(0, ...layers.filter((l) => l.color !== outer.color).map((l) => l.spread).filter((s) => s < outer.spread))
    const s = outer.spread
    ring = { top: r.top + px(a.top) - s, bottom: r.bottom - px(a.bottom) + s, left: r.left + px(a.left) - s, right: r.right - px(a.right) + s }
    color = outer.color
    thick = s - under
  } else {
    const s = getComputedStyle(t)
    if (s.outlineStyle !== 'none' && px(s.outlineWidth)) {
      const o = px(s.outlineOffset) + px(s.outlineWidth)
      ring = { top: r.top - o, bottom: r.bottom + o, left: r.left - o, right: r.right + o }
      color = s.outlineColor
      thick = px(s.outlineWidth)
    }
  }
  // The line under the open tab: an inset shadow along its bottom, or a bottom border
  const sel = t.parentElement.querySelector('[role=tab][aria-selected=true]')
  const ss = getComputedStyle(sel)
  const line = parse(ss.boxShadow).filter((l) => l.inset && l.y < 0).reduce((m, l) => Math.max(m, -l.y), 0) || px(ss.borderBottomWidth)
  const sr = sel.getBoundingClientRect()
  const rg = document.createRange(); rg.selectNodeContents(t)
  const label = rg.getBoundingClientRect()
  // The bar's color behind the tab: the first background that isn't clear
  let bg = 'rgba(0, 0, 0, 0)'
  for (let e = t; e && bg === 'rgba(0, 0, 0, 0)'; e = e.parentElement) bg = getComputedStyle(e).backgroundColor
  if (bg === 'rgba(0, 0, 0, 0)') bg = getComputedStyle(document.body).backgroundColor
  const list = t.parentElement.getBoundingClientRect()
  return { text: t.textContent.trim(), visible: t.matches(':focus-visible'), selected: t === sel, ring, color, focus, thick, line, lineTop: sr.bottom - line, tab: { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, label: { top: label.top, bottom: label.bottom, left: label.left, right: label.right }, list: { top: list.top, bottom: list.bottom, left: list.left, right: list.right }, bg }
}'''

def rgb(c):
    n = [float(x) for x in re.findall(r'[\d.]+', c)[:3]]
    return n if len(n) == 3 else None
def lum(c):
    f = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = [f(v / 255) for v in c]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
def contrast(a, b):
    x, y = sorted([lum(a), lum(b)], reverse=True)
    return (x + 0.05) / (y + 0.05)

def ring_checks(label, m):
    if m.get('error'):
        check(f'{label}: focus lands on a tab', False, m)
        return
    check(f'{label}: the ring shows for the keyboard', m['visible'] and m['ring'] is not None, m)
    if not m['ring']: return
    ring, tab, lab = m['ring'], m['tab'], m['label']
    check(f'{label}: arrow keys open the tab they move to', m['selected'], m)
    check(f'{label}: the ring is in the focus color', rgb(m['color']) == rgb(m['focus']), (m['color'], m['focus']))
    check(f'{label}: the ring is at least 2px thick', m['thick'] >= 2, m['thick'])
    c = contrast(rgb(m['color']), rgb(m['bg'])) if rgb(m['bg']) else 0
    check(f'{label}: the ring has 3:1 contrast against the tab bar', c >= 3, (round(c, 2), m['color'], m['bg']))
    gap = m['lineTop'] - ring['bottom']
    check(f'{label}: the ring ends 2px or more above the open tab\'s line', m['line'] > 0 and gap >= 2 - 0.01, {'gap': round(gap, 2), 'line': m['line']})
    inside = ring['top'] >= tab['top'] - 0.5 and ring['left'] >= tab['left'] - 0.5 and ring['right'] <= tab['right'] + 0.5 and ring['top'] >= m['list']['top'] - 0.5
    check(f'{label}: the ring stays inside the tab, clear of the bar\'s edges', inside, {'ring': ring, 'tab': tab})
    t = m['thick']
    clear = ring['top'] + t <= lab['top'] + 0.5 and ring['bottom'] - t >= lab['bottom'] - 0.5 and ring['left'] + t <= lab['left'] + 0.5 and ring['right'] - t >= lab['right'] - 0.5
    check(f'{label}: the ring goes round the label without covering it', clear, {'ring': ring, 'label': lab})

def keyboard_to_tab(p, box):
    """Clicks the first tab, checks no ring shows, then moves on with the arrow key"""
    tab = p.locator(box).nth(0).locator('[role=tab]').first
    tab.scroll_into_view_if_needed()
    p.evaluate("document.activeElement && document.activeElement.blur()")
    tab.click()
    clicked = tab.evaluate("(t) => document.activeElement === t ? getComputedStyle(t, '::after').content === 'none' && !t.matches(':focus-visible') : null")
    if clicked is None:
        # In a note the click doesn't take focus from the text, so focus the tab as the keyboard would
        p.keyboard.press('Shift')
        tab.evaluate('(t) => t.focus()')
    p.keyboard.press('ArrowRight')
    return clicked

def shoot(p, name):
    if not SHOTS: return
    os.makedirs(SHOTS, exist_ok=True)
    el = p.evaluate_handle("document.activeElement.closest('[data-hb-tabs]')")
    el.as_element().screenshot(path=os.path.join(SHOTS, f'{name}.png'))

def run_boxes(p, label, shots):
    n = p.locator('[data-hb-tabs]').count()
    check(f'{label}: finds the tabs', n >= 2, n)
    for i in range(n):
        kind = p.locator('[data-hb-tabs]').nth(i).evaluate("(b) => b.matches('.hb-codegroup') ? (b.dataset.hbSync === 'pm' ? 'package manager tabs' : 'code tabs') : 'tabs'")
        clicked = keyboard_to_tab(p, f'[data-hb-tabs] >> nth={i}')
        if clicked is not None: check(f'{label} {kind}: no ring after a click', clicked)
        ring_checks(f'{label} {kind}', p.evaluate(MEASURE))
        shoot(p, f'{shots}-{i}')
        p.keyboard.press('ArrowLeft')

def note(p):
    p.goto(URL); p.wait_for_selector('.h-editor')
    p.evaluate("(t) => __hatch.state.vault.write('Install.md', t)", NOTE)
    p.evaluate("__hatch.open('Install.md')")
    p.wait_for_selector('[data-hb-tabs] [role=tab]')
    p.wait_for_function("document.querySelectorAll('[data-hb-tabs]').length >= 2")

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for scheme in ['light', 'dark']:
        p = b.new_page(viewport={'width': 1280, 'height': 900}, device_scale_factor=2 if SHOTS else 1, color_scheme=scheme)
        note(p)
        run_boxes(p, f'note {scheme}', f'note-{scheme}')
        p.close()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3 if SHOTS else 1, is_mobile=True, has_touch=True)
    p = ctx.new_page()
    note(p)
    run_boxes(p, 'note phone', 'note-phone')
    ctx.close()

    with tempfile.TemporaryDirectory() as tmp:
        spec = {'sites': [
            {'name': 'blog', 'config': {'title': 'Blog', 'kind': 'blog', 'folders': ['']}, 'files': {'Install.md': NOTE}},
            {'name': 'docs', 'config': {'title': 'Docs', 'kind': 'docs', 'folders': ['Docs']}, 'files': DOCS},
        ]}
        with open(os.path.join(tmp, 'spec.json'), 'w') as f: f.write(json.dumps(spec))
        done = subprocess.run(['npx', 'tsx', os.path.join(HERE, 'responsive-sites.ts'), os.path.join(tmp, 'spec.json'), os.path.join(tmp, 'out')], cwd=ROOT, capture_output=True, text=True, check=False)
        pages = []
        if done.returncode == 0:
            with open(os.path.join(tmp, 'out', 'pages.json')) as f: pages = json.load(f)
        for site in ['blog', 'docs']:
            path = next((x for x in pages if x.startswith(site + '/') and 'install' in x.lower()), None)
            check(f'the {site} site builds', path, done.stderr[-300:] or pages)
            if not path: continue
            for label, vp, scheme in [('desktop light', {'width': 1280, 'height': 900}, 'light'), ('desktop dark', {'width': 1280, 'height': 900}, 'dark'), ('phone light', {'width': 390, 'height': 844}, 'light'), ('phone dark', {'width': 390, 'height': 844}, 'dark')]:
                p = b.new_page(viewport=vp, device_scale_factor=2 if SHOTS else 1, color_scheme=scheme, has_touch='phone' in label)
                p.goto('file://' + os.path.join(tmp, 'out', path))
                if site == 'docs':
                    check(f'{site} {label}: the install command has package manager tabs', p.locator('[data-hb-sync=pm]').count() == 1)
                run_boxes(p, f'{site} {label}', f'{site}-{label.replace(" ", "-")}')
                p.close()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nAll passed')
sys.exit(1 if failures else 0)
