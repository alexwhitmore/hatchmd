"""Phone layout checks: every screen at 320, 375 and 390 wide, and in landscape.

For each screen and state it fails on:
- the page scrolling sideways
- anything that sticks out past the edge of the screen
- a box that scrolls sideways and isn't a table, code block, chart, board or tab strip
- a dialog, menu or popover taller than the screen
- a control cut off by its container
- a text field under 16px (iOS zooms the page when you tap one)
- a touch target under 44px
- a label that wraps, text cut off with no ellipsis, a squashed control, or an icon button
  filling its row (scripts/fit_detect.py, which scripts/fit-check.py also runs on desktop)

Published sites on phones also fail on (SITE_LAYOUT):
- header links that sit on their own row but don't line up with the page's text
- body text over 18px or under 14.5px, a line height outside 1.35 to 1.9, or a page title over 34px
- a page that zooms on a double tap (html needs touch-action: manipulation)
- a gap over 96px between two blocks of a page
- a footer row that doesn't start on the footer's left edge
- a chart or diagram picture (by its alt text) shrunk below 35% of its width
- the site title cut short while the header has room for it
At every width, post and project lists whose text doesn't line up with the page's fail too, and so do tables
whose grid lines differ in thickness or whose cells are aligned differently.

Usage: python3 scripts/responsive-check.py <url> [shots-dir]
  ONLY=menu,settings   run only states whose name contains one of these
  SIZES=320            run only these widths (or "landscape")
  ALL_SHOTS=1          screenshot every state, not just failing ones
"""
import importlib.util, json, os, re, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch
from fit_detect import FIT

BASE = sys.argv[1].rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
ONLY = [s for s in os.environ.get('ONLY', '').split(',') if s]
SIZES = [s for s in os.environ.get('SIZES', '').split(',') if s]
ALL_SHOTS = bool(os.environ.get('ALL_SHOTS'))
if SHOTS: os.makedirs(SHOTS, exist_ok=True)

VIEWPORTS = [('320', 320, 568), ('375', 375, 667), ('390', 390, 844), ('landscape', 844, 390)]

# The vault from the screenshot tour, plus one note with everything that tends to be too wide
_spec = importlib.util.spec_from_file_location('tour_notes', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tour.py'))
_src = open(_spec.origin).read()
NOTES = {}
exec(_src[_src.index('NOTES = {'):_src.index('def shot(')], {}, NOTES)
NOTES = NOTES['NOTES']

LONG = 'https://example.com/a/very/long/address/that/does/not/break/on/its/own/because-it-has-no-spaces-in-it-at-all/and-keeps-going/index.html'
NOTES['Wide things.md'] = '''---
tags: [responsive, a-really-long-tag-name-that-goes-on-and-on, work, planning, mobile, web]
source: {LONG}
owner: Someone With A Very Long Name Indeed, Head of Everything
due: 2026-12-15
done: false
---
# Supercalifragilisticexpialidocious-and-then-some-more-letters heading

A paragraph with a long address in it: {LONG} and `some_inline_code_that_is_also_very_long_and_has_no_spaces_at_all_in_it()`.

Averyveryverylongwordwithnospacesthatjustkeepsgoingandgoingandgoingpasttheedgeofthescreen.

| Quarter | Planned | Spent | Left | Owner | Notes | Status | Reviewed |
| --- | ---: | ---: | ---: | --- | --- | --- | --- |
| Q1 hosting and infrastructure | $1,200 | $940 | $260 | Sam | Moved to a smaller plan in March | Done | Yes |
| Q2 design | $3,000 | $3,400 | -$400 | Priya | Over because of the brand work | Review | No |
| Q3 hiring | $8,000 | $2,100 | $5,900 | Alex | Two roles still open | Doing | No |

```ts
export const aVeryLongLineOfCode = someFunction(withManyArguments, andAnotherArgument, { and: 'an options object', that: 'goes on for a while' })
```

> [!warning] A callout with a long title that should wrap instead of pushing the page wider than the screen
> Text in a callout, with a long address: {LONG}
>
> | Area | Planned | Spent | Left | Owner |
> | --- | --- | --- | --- | --- |
> | Hosting | $1,200 | $940 | $260 | Sam |
>
> ```bash
> curl -X POST https://example.com/api/v1/a/long/endpoint -H "Authorization: Bearer token" -d '{"a":1}'
> ```
>
> > [!note] Nested
> > A callout inside a callout.

> A plain quote. {LONG}

- [ ] A task with a long line of text that wraps onto a second line on a phone, and a [[Q4 planning]] link
- [x] Done
  - Nested
    - Deeper
      - Deeper still
        - And again
          - Six levels down with enough text that it has to wrap at this depth

1. First
2. Second

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2} \\quad\\text{and}\\quad \\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6} \\quad\\text{and}\\quad e^{i\\pi} + 1 = 0 \\quad\\text{and}\\quad a^2 + b^2 = c^2
$$

```chart
type: line
title: A chart with a long title that should wrap or shrink on a narrow screen
labels: [January, February, March, April, May, June, July, August, September, October, November, December]
series:
  - title: Pages read this year
    data: [12, 30, 8, 22, 17, 40, 31, 12, 9, 28, 33, 21]
  - title: Pages written this year
    data: [2, 3, 8, 12, 7, 4, 11, 2, 19, 8, 3, 1]
```

```chart
type: pie
title: Where the time went
labels: [Meetings, Writing, Building, Reviewing, Support]
series:
  - title: Hours
    data: [12, 30, 8, 22, 17]
```

```progress
title: A progress bar with a long title that should wrap instead of overflowing the screen edge
value: 7
max: 12
```

```tabs
tab: Mac
Install with **brew**.
tab: Linux
Install with apt.
tab: Windows
Install with winget.
tab: Android
From the store.
tab: iPhone and iPad
From the store.
tab: Self hosted server
Docker.
```

```button
text: A button with quite a long label that might not fit on one line of a phone
link: "[[Q4 planning]]"
```

```toc
depth: 3
```

```form
title: Get in touch
folder: Leads
fields:
  - Name*
  - Email (email)*
  - Topic (Sales and partnerships with a long name | Support)
  - Message (long)
button: Send
```

![Launch talk](https://www.youtube.com/watch?v=dQw4w9WgXcQ)

![A page](https://example.com/some/page)

![[Projects/Cabin.assets/site-sketch.png]]

![[Website refresh#Tasks]]

```base
filters:
  and:
    - file.inFolder("Books")
views:
  - type: table
    name: Shelf
    order: [file.name, author, status, rating, pages]
```

Text with a footnote.[^1] And #a-tag and ==highlight== and a [link]({LONG}).

[^1]: The footnote, with an address {LONG}

## A second heading

### A third

---

Done.
'''.replace('{LONG}', LONG)
NOTES['Books.base'] = NOTES['Books.base'] + '  - type: list\n    name: List\n  - type: chart\n    name: Chart\n    chart:\n      kind: bar\n      x: status\n'
NOTES['Projects/A note with a very long name that goes on well past the width of a phone sidebar.md'] = '# Long name\n\nShort.\n'

# Boxes that may scroll sideways on their own: wide content with a visible cue
ALLOWED_SCROLL = ', '.join([
    '.h-table-wrap', 'pre', '.h-code', '.h-code > code', '.hb-chart', '.h-rendered-out', '.prose .table', '.prose .math', '.prose .diagram', '.top nav',
    '[role=tablist]', '.h-gallery-cats', '.h-base-table-wrap', '.h-base-board', '.h-board', '.h-board-cols', '.h-diff', '.h-base-scroll', '.h-canvas-node-scroll', '.h-base-source textarea', '.h-kbbar-tools',
])

DETECT = r"""
(opts) => {
  // The size asked for, not innerWidth: a phone browser zooms out to fit a page that's too wide, and innerWidth grows with it
  const W = opts.width, H = opts.height, out = []
  const coarse = matchMedia('(pointer: coarse)').matches
  const desc = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.') : ''
    const label = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)
    const up = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className.trim().split(/\s+/)[0] : ''
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (up ? ' in .' + up : '') + (label ? ' "' + label + '"' : '')
  }
  const push = (kind, el, detail) => out.push({ kind, el: desc(el), detail })
  const de = document.documentElement
  if (de.scrollWidth > W + 1) out.push({ kind: 'page-scroll', el: 'html', detail: `scrollWidth ${de.scrollWidth} > ${W}` })
  else if (document.body.scrollWidth > W + 1) out.push({ kind: 'page-scroll', el: 'body', detail: `scrollWidth ${document.body.scrollWidth} > ${W}` })

  const styles = new WeakMap()
  const cs = (el) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s) } return s }
  // The region an element's children can show in: every clipping ancestor cuts it down
  const clips = new WeakMap()
  const INF = { l: -1e9, r: 1e9, t: -1e9, b: 1e9, by: null }
  const clipFor = (el) => {
    if (!el || el === de || el === document.body) return INF
    if (clips.has(el)) return clips.get(el)
    const s = cs(el)
    let c = s.position === 'fixed' ? INF : clipFor(s.position === 'absolute' ? (el.offsetParent || el.parentElement) : el.parentElement)
    if (s.overflowX !== 'visible' || s.contain.includes('paint')) {
      const r = el.getBoundingClientRect()
      c = { l: Math.max(c.l, r.left), r: Math.min(c.r, r.right), t: Math.max(c.t, r.top), b: Math.min(c.b, r.bottom), by: el }
    }
    clips.set(el, c)
    return c
  }
  const hiddenUp = (el) => { for (let e = el; e && e !== de; e = e.parentElement) { const s = cs(e); if (s.visibility === 'hidden' || s.opacity === '0') return true
      // the usual "for screen readers only" box
      if (s.position === 'absolute' && (s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') && e.offsetWidth <= 2) return true } return false }
  // what makes a box scroll: the deepest thing in it that reaches furthest right
  const widest = (box) => {
    const edge = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth
    let best = null, far = edge + 1
    for (const k of box.querySelectorAll('*')) {
      const kr = k.getBoundingClientRect()
      if (kr.width < 1 || kr.right < far) continue
      let cut = false
      for (let e = k.parentElement; e && e !== box; e = e.parentElement) if (cs(e).overflowX !== 'visible') { cut = true; break }
      if (!cut) { best = k; far = kr.right }
    }
    return best ? desc(best) : 'nothing found'
  }
  const CONTROL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], [role=treeitem], [role=link]'
  const TEXT_INPUT = /^(text|email|search|url|tel|password|number|date|time|datetime-local|month|week|)$/
  const seen = new Set()
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    const s = cs(el)
    if (s.visibility === 'hidden' || s.display === 'contents') continue
    const parent = s.position === 'fixed' ? null : s.position === 'absolute' ? (el.offsetParent || el.parentElement) : el.parentElement
    const c = parent ? clipFor(parent) : INF
    const v = { l: Math.max(r.left, c.l), r: Math.min(r.right, c.r), t: Math.max(r.top, c.t), b: Math.min(r.bottom, c.b) }
    const shown = v.r - v.l > 0.5 && v.b - v.t > 0.5
    // sticks out past the screen edge
    if (shown && v.l < W && v.r > 0 && (v.r > W + 1 || v.l < -1) && !hiddenUp(el)) {
      // a drawer on its way off screen is fine
      if (!(s.position === 'fixed' && (r.right <= 1 || r.left >= W - 1))) push('offscreen', el, `left ${Math.round(v.l)} right ${Math.round(v.r)} of ${W}`)
    }
    // scrolls sideways on its own
    if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && shown && !el.matches(opts.allowed) && !hiddenUp(el)) push('inner-scroll', el, `scrollWidth ${el.scrollWidth} > ${el.clientWidth}, widest: ${widest(el)}`)
    // text that runs out of its box: a long word or address that doesn't wrap
    if (s.overflowX === 'visible' && !s.display.startsWith('inline') && s.display !== 'contents' && el.scrollWidth > el.clientWidth + 1 && shown && !hiddenUp(el) && !el.closest(opts.allowed) && !el.closest('svg, .h-canvas-node')) {
      let far = 0
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.textContent.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const q of range.getClientRects()) far = Math.max(far, q.right - r.right)
      }
      if (far > 1) push('spill', el, `text runs ${Math.round(far)}px past its box`)
    }
    // floating things taller than the screen
    if (s.position === 'fixed' && shown && (r.bottom > H + 1 || r.top < -1) && r.top < H && r.bottom > 0 && !hiddenUp(el) && el.matches('[role=dialog], [role=menu], [role=listbox], .h-menu, .h-popover, .h-toast, .h-toasts, .h-dialog, .h-bubble') && s.overflowY !== 'auto' && s.overflowY !== 'scroll') push('too-tall', el, `top ${Math.round(r.top)} bottom ${Math.round(r.bottom)} of ${H}`)
    // a control pushed right out of a box that hides what doesn't fit (not one slid away on purpose, which is transformed)
    if (!shown && c.by && el.matches(CONTROL) && (r.left >= c.r - 0.5 || r.right <= c.l + 0.5) && r.top < c.b && r.bottom > c.t && !hiddenUp(el) && /hidden|clip/.test(cs(c.by).overflowX) && !c.by.matches(opts.allowed)) {
      let moved = false
      for (let e = el; e && e !== c.by.parentElement; e = e.parentElement) if (cs(e).transform !== 'none' || cs(e).position === 'fixed') { moved = true; break }
      if (!moved) push('clipped', el, `hidden by ${desc(c.by)}`)
    }
    if (!shown || hiddenUp(el)) continue
    const onScreen = v.l < W && v.r > 0 && v.t < H && v.b > 0
    // a button that sits in a header bar (Copy in a code block's tabs or title) is centered in it
    if (el.matches('.hb-copy')) {
      const bar = el.closest('.hb-codegroup')?.querySelector(':scope > .hb-tablist') || el.closest('figure.code')?.querySelector('.code-title')
      if (bar) { const q = bar.getBoundingClientRect(), off = Math.abs((r.top - q.top) - (q.bottom - r.bottom)); if (off > 2) push('off-center', el, `${Math.round(r.top - q.top)}px above, ${Math.round(q.bottom - r.bottom)}px below in ${desc(bar)}`) }
    }
    if (el.matches(CONTROL)) {
      // cut off by a box that doesn't scroll
      if (c.by && !el.disabled) {
        const cut = Math.max(c.l - r.left, r.right - c.r)
        const how = cs(c.by).overflowX
        if (cut > 2 && (how === 'hidden' || how === 'clip') && !el.closest(opts.allowed) && !c.by.matches(opts.allowed)) push('clipped', el, `${Math.round(cut)}px cut off by ${desc(c.by)}`)
      }
      if (coarse && onScreen && !el.disabled && s.pointerEvents !== 'none') {
        // 16px text in fields
        const tag = el.tagName.toLowerCase()
        if ((tag === 'input' && TEXT_INPUT.test(el.getAttribute('type') || '')) || tag === 'textarea' || tag === 'select') {
          const fs = parseFloat(s.fontSize)
          if (fs < 16) push('small-input', el, `font-size ${fs}px`)
        }
        // touch targets, counting a pseudo-element that widens the hit area and the label around a box
        const inText = tag === 'a' && s.display.startsWith('inline') && el.closest('p, li, td, th, blockquote, h1, h2, h3, h4, h5, h6, footer, .h-editor, .h-setting-desc, .h-hint, .h-kit-note')
        // a "for screen readers only" control isn't there to tap
        const srOnly = s.position === 'absolute' && s.clipPath === 'inset(50%)' && el.offsetWidth <= 2
        if (!inText && !srOnly && !el.closest('.h-canvas-node')) {
          let box = { l: r.left, r: r.right, t: r.top, b: r.bottom }
          const grow = (b) => { box = { l: Math.min(box.l, b.left), r: Math.max(box.r, b.right), t: Math.min(box.t, b.top), b: Math.max(box.b, b.bottom) } }
          const lab = (tag === 'input' || tag === 'select' || el.matches('[role=switch], [role=checkbox], [role=radio]')) && el.closest('label')
          if (lab) grow(lab.getBoundingClientRect())
          for (const pe of ['::before', '::after']) {
            const p = getComputedStyle(el, pe)
            if (p.content === 'none' || p.position !== 'absolute') continue
            const n = (x) => parseFloat(x) || 0
            if (s.position === 'static' || s.overflowX !== 'visible') continue
            const bl = n(s.borderLeftWidth), bt = n(s.borderTopWidth), br = n(s.borderRightWidth), bb = n(s.borderBottomWidth)
            grow({ left: r.left + bl + n(p.left), top: r.top + bt + n(p.top), right: r.right - br - n(p.right), bottom: r.bottom - bb - n(p.bottom) })
          }
          const w = box.r - box.l, h = box.b - box.t
          if (w < 43.5 || h < 43.5) {
            const key = desc(el).replace(/ ".*$/, '')
            if (!seen.has(key)) { seen.add(key); push('small-target', el, `${Math.round(w)}x${Math.round(h)}`) }
          }
        }
      }
    }
  }
  // keep the outermost of nested offscreen boxes plus the innermost, drop repeats
  const uniq = new Map()
  for (const o of out) { const k = o.kind + '|' + o.el.replace(/ ".*$/, ''); if (!uniq.has(k)) uniq.set(k, { ...o, n: 1 }); else uniq.get(k).n++ }
  return [...uniq.values()]
}
"""

failures = []   # (viewport, state, kind, el, detail)
setup_errors = []
counts = {}


def want(name):
    return not ONLY or any(o in name for o in ONLY)


class Run:
    def __init__(self, page, vp, size):
        self.p, self.vp, self.size = page, vp, size

    def check(self, name, scroll=None, settle=250):
        """Look at the page as it is now. `scroll` is a selector to also check scrolled to its end."""
        p = self.p
        p.wait_for_timeout(settle)
        found = p.evaluate(DETECT, {'allowed': ALLOWED_SCROLL, 'width': self.size[0], 'height': self.size[1]})
        found += p.evaluate(FIT, {'width': self.size[0], 'height': self.size[1]})
        if scroll:
            p.evaluate("(sel) => { for (const el of document.querySelectorAll(sel)) el.scrollTop = el.scrollHeight }", scroll)
            p.wait_for_timeout(200)
            more = p.evaluate(DETECT, {'allowed': ALLOWED_SCROLL, 'width': self.size[0], 'height': self.size[1]})
            more += p.evaluate(FIT, {'width': self.size[0], 'height': self.size[1]})
            have = {(f['kind'], f['el'].split(' "')[0]) for f in found}
            found += [f for f in more if (f['kind'], f['el'].split(' "')[0]) not in have]
        counts[name] = counts.get(name, 0) + 1
        for f in found:
            failures.append((self.vp, name, f['kind'], f['el'], f['detail'] + (f" (x{f['n']})" if f['n'] > 1 else '')))
        if SHOTS and (ALL_SHOTS or found):
            p.screenshot(path=f'{SHOTS}/{self.vp}-{re.sub(r"[^a-z0-9]+", "-", name.lower())}.png')
        return found

    def state(self, name, setup, scroll=None, after=None):
        if not want(name): return
        # A line per state, so a long run shows where it is (and where it stopped)
        print(f'  {self.vp} {name}', file=sys.stderr, flush=True)
        try:
            setup(self.p)
            self.check(name, scroll)
        except Exception as e:  # a state we couldn't reach is a failure too: it means lost coverage
            setup_errors.append((self.vp, name, str(e).split('\n')[0][:200]))
            if SHOTS:
                try: self.p.screenshot(path=f'{SHOTS}/{self.vp}-{re.sub(r"[^a-z0-9]+", "-", name.lower())}-setup.png')
                except Exception: pass
        finally:
            try:
                if after: after(self.p)
                reset(self.p)
            except Exception:
                pass


def reset(p):
    for _ in range(2): p.keyboard.press('Escape')
    p.evaluate("""(() => {
      document.activeElement?.blur?.()
      // a tap outside closes any popover still open
      for (const type of ['pointerdown', 'mousedown']) document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 1, clientY: 1 }))
      __hatch.set({ galleryOpen: false, importOpen: false, templatePicker: null, panel: null, sidebarOpen: false, settingsOpen: false, paletteOpen: false })
      for (const t of [...__hatch.state.toasts]) __hatch.dismissToast(t.id)
    })()""")
    p.wait_for_timeout(250)


def seed(p):
    for path, text in NOTES.items():
        p.evaluate("([path, text]) => __hatch.state.vault.fs.writeText(path, text)", [path, text])
    p.evaluate("__hatch.state.vault.syncFromDisk()")
    p.wait_for_timeout(600)


def open_(path, wait=None, timeout=10000):
    def go(p):
        p.evaluate("(path) => __hatch.open(path)", path)
        if wait: p.wait_for_selector(wait, timeout=timeout)
        p.wait_for_timeout(300)
    return go


def caret_end(p):
    p.evaluate("(() => { const v = __hatch.editor.view; const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.atEnd(v.state.doc))); v.focus() })()")


def select_word(p, word):
    p.evaluate("""((word) => { const v = __hatch.editor.view; let at = -1
      v.state.doc.descendants((n, pos) => { if (at < 0 && n.isText && n.text.includes(word)) at = pos + n.text.indexOf(word) })
      const S = v.state.selection.constructor
      v.focus(); v.dispatch(v.state.tr.setSelection(S.create(v.state.doc, at, at + word.length))) })""", word)


def app_states(r):
    p = r.p
    note = open_('Projects/Website refresh.md', '.hb-progress')

    # -- notes
    r.state('note', note)
    r.state('note: components', open_('Q4 planning.md', '.hb-chart'), scroll='.h-content, .h-scroll, main')
    def wide(p):
        open_('Wide things.md', '.h-editor table')(p)
        p.wait_for_timeout(900)
    r.state('note: wide things', wide)
    # every screenful of the long note, so nothing below the fold is missed
    def wide_steps(p):
        wide(p)
        sc = "(() => { let el = document.querySelector('.h-editor'); while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; return el })()"
        n = p.evaluate(f"Math.ceil({sc}.scrollHeight / innerHeight)")
        for i in range(1, min(n, 14)):
            p.evaluate(f"{sc}.scrollTop = {i} * innerHeight * 0.9"); p.wait_for_timeout(150)
            r.check(f'note: wide things, part {i}')
    r.state('note: wide things, end', wide_steps)
    r.state('note: daily with embed', open_('Journal/2026-11-29.md', '.h-note-embed-body'))
    r.state('note: long name', open_('Projects/A note with a very long name that goes on well past the width of a phone sidebar.md', '.h-editor h1'))
    r.state('note: not found', lambda p: (p.evaluate("__hatch.open('Nope/Not here.md')"), p.wait_for_timeout(400)))

    # -- editor popups
    def slash(p):
        open_('Journal/2026-11-29.md', '.h-note-embed-body')(p)
        caret_end(p); p.keyboard.press('Enter'); p.keyboard.type('/')
        p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    r.state('editor: slash menu', slash, after=lambda p: (p.keyboard.press('Escape'), p.keyboard.press('Backspace')))
    def bubble(p):
        note(p); select_word(p, 'pricing'); p.wait_for_selector('.h-bubble:not([hidden])')
    r.state('editor: selection toolbar', bubble)
    def bubble_edge(p):
        note(p); select_word(p, 'launch'); p.wait_for_selector('.h-bubble:not([hidden])')
    r.state('editor: selection toolbar at the right edge', bubble_edge)
    def link_pop(p):
        bubble(p); p.locator('.h-bubble button[aria-label*="ink"]').first.click(); p.wait_for_timeout(300)
    r.state('editor: link box', link_pop)
    def wikilink(p):
        open_('Journal/2026-11-29.md', '.h-note-embed-body')(p)
        caret_end(p); p.keyboard.press('Enter'); p.keyboard.type('[[Pro'); p.wait_for_timeout(500)
    r.state('editor: link suggestions', wikilink, after=lambda p: (p.keyboard.press('Escape'), [p.keyboard.press('Backspace') for _ in range(6)]))
    def table_tools(p):
        open_('Q4 planning.md', '.h-editor table')(p)
        cell = p.locator('.h-editor .h-table-wrap td').nth(1); cell.tap() if p.evaluate("matchMedia('(pointer: coarse)').matches") else cell.click(); p.wait_for_selector('.h-table-tools.on'); p.wait_for_timeout(200)
    r.state('editor: table controls', table_tools)
    def table_menu(p):
        table_tools(p); p.locator('.h-tt-col').click(); p.wait_for_selector('.h-tt-menu:not([hidden])')
    r.state('editor: table menu', table_menu)
    def block_source(p):
        note(p); p.locator('.hb-progress').click(); p.wait_for_timeout(400)
    r.state('editor: component source', block_source)

    # -- top bar menus, properties
    def note_menu(p):
        note(p); p.click('button[aria-label="Note actions"]'); p.wait_for_selector('.h-menu:not([hidden])')
    r.state('menu: note actions', note_menu)
    # The phone app keeps Add icon and Add cover in the note's menu, off the page
    def header_action(p, label):
        b = p.locator(f'.h-header-controls button:has-text("{label}")')
        if b.count() and b.first.is_visible(): b.first.click()
        else:
            p.click('.h-topbar [aria-label="Note actions"]'); p.get_by_role('menuitem', name=label).click()
        p.wait_for_timeout(400)
    def icon_picker(p):
        note(p); header_action(p, 'Add icon')
    r.state('picker: icon', icon_picker)
    def cover_picker(p):
        note(p); header_action(p, 'Add cover')
    r.state('picker: cover', cover_picker)
    def sites(p):
        note(p); p.click('.h-sites-btn'); p.wait_for_selector('.h-sites')
    r.state('sites popover', sites)

    # -- sidebar
    def sidebar(p):
        note(p); p.evaluate("__hatch.toggleSidebar(true)"); p.wait_for_timeout(450)
    r.state('sidebar', sidebar)
    def sidebar_new(p):
        sidebar(p); p.click('.h-sidebar button[aria-label="New"]'); p.wait_for_timeout(300)
    r.state('sidebar: new menu', sidebar_new)
    def tree_menu(p):
        sidebar(p); p.locator('.h-sidebar [role=treeitem]').nth(2).focus(); p.keyboard.press('Shift+F10'); p.wait_for_selector('.h-menu:not([hidden])')
    r.state('sidebar: note menu', tree_menu)
    def vault_menu(p):
        sidebar(p); p.locator('.h-vault').click(); p.wait_for_timeout(300)
    r.state('sidebar: vault menu', vault_menu)

    # -- palette
    r.state('palette', lambda p: (note(p), p.evaluate("__hatch.openPalette('')"), p.wait_for_selector('.h-palette-item')))
    r.state('palette: commands', lambda p: (note(p), p.evaluate("__hatch.openPalette('>')"), p.wait_for_selector('.h-palette-item')))
    r.state('palette: search', lambda p: (note(p), p.evaluate("__hatch.openPalette('pricing')"), p.wait_for_timeout(600)))
    r.state('palette: nothing found', lambda p: (note(p), p.evaluate("__hatch.openPalette('zzzzqqqq nothing like this anywhere at all')"), p.wait_for_timeout(500)))

    # -- panels
    panels = p.evaluate("__hatch.plugins.panels.all().map((x) => x.pluginId ? x.pluginId + ':' + x.id : x.id)")
    for pid in panels:
        def panel(p, pid=pid):
            open_('Q4 planning.md', '.hb-chart')(p)
            p.evaluate("(id) => __hatch.togglePanel(id)", pid); p.wait_for_selector('.h-rightpanel'); p.wait_for_timeout(900)
        r.state(f'panel: {pid.split(":")[-1]}', panel)
    def tag_color(p):
        open_('Q4 planning.md', '.hb-chart')(p)
        p.evaluate("(id) => __hatch.togglePanel(id)", next(x for x in panels if x.endswith('tags'))); p.wait_for_selector('.h-tag-color')
        p.locator('.h-tag-color').first.click(); p.wait_for_selector('.h-tag-swatch'); p.wait_for_timeout(200)
    r.state('panel: tags, picking a color', tag_color)
    def comment(p):
        note(p); select_word(p, 'pricing'); p.wait_for_selector('.h-bubble:not([hidden])')
        p.locator('.h-bubble button[aria-label="Comment"]').click(); p.wait_for_selector('.h-comment-draft')
        p.keyboard.type('Should this say plans instead? It reads a little odd to me on the pricing page.')
    r.state('panel: comments, writing one', comment)

    # -- collections
    base = open_('Projects.base', '.h-base-bcard')
    r.state('collection: board', base)
    def base_tab(file, tab, wait):
        def go(p):
            open_(file, '.h-base-tabs')(p)
            p.click(f'[role=tab]:has-text("{tab}")'); p.wait_for_selector(wait); p.wait_for_timeout(300)
        return go
    table = base_tab('Books.base', 'Shelf', '.h-base-table')
    r.state('collection: table', table)
    r.state('collection: cards', base_tab('Books.base', 'Cards', '.h-base-card, .h-base-cards'))
    r.state('collection: list', base_tab('Books.base', 'List', '.h-base-list, .h-base-row, [role=tabpanel]'))
    r.state('collection: chart', base_tab('Books.base', 'Chart', '.h-base-chart, [role=tabpanel] svg'))
    for tool in ['Filter', 'Sort', 'Properties']:
        def pop(p, tool=tool):
            table(p); p.locator(f'.h-base-tool:has-text("{tool}")').first.click(); p.wait_for_selector('.h-base-pop'); p.wait_for_timeout(200)
        r.state(f'collection: {tool.lower()} popover', pop)
    def filter_row(p):
        table(p); p.locator('.h-base-tool:has-text("Filter")').first.click(); p.wait_for_selector('.h-base-pop')
        p.locator('.h-base-pop button:has-text("Add")').first.click(); p.wait_for_timeout(300)
    r.state('collection: filter popover with a filter', filter_row)
    def sort_row(p):
        table(p); p.locator('.h-base-tool:has-text("Sort")').first.click(); p.wait_for_selector('.h-base-pop')
        p.wait_for_timeout(300)
    r.state('collection: sort popover with a sort', sort_row)
    r.state('collection: add view menu', lambda p: (table(p), p.click('button[aria-label="Add a view"]'), p.wait_for_selector('.h-menu:not([hidden])')))
    r.state('collection: view options menu', lambda p: (table(p), p.click('button[aria-label="View options"]'), p.wait_for_selector('.h-menu:not([hidden])')))
    def cell_edit(p):
        table(p); p.locator('.h-base-edit').first.click(force=True); p.wait_for_timeout(300)
    r.state('collection: editing a cell', cell_edit)
    def card_menu(p):
        base(p); p.locator('.h-base-bcard button[aria-haspopup=menu]').first.click(force=True); p.wait_for_selector('.h-menu:not([hidden])')
    r.state('collection: move card menu', card_menu)
    def yaml(p):
        table(p)
        direct = p.locator('button[aria-label="Edit the collection\'s YAML"]')
        if direct.count() and direct.first.is_visible(): direct.first.click()
        else:
            p.click('button[aria-label="View options"]'); p.locator('.h-menu [role=menuitem]:has-text("YAML")').click()
        p.wait_for_timeout(600)
    r.state('collection: YAML', yaml)
    def folder_board(p):
        note(p); p.evaluate("__hatch.openBoard('Projects')"); p.wait_for_selector('.h-board-card')
    r.state('board: folder', folder_board)

    # -- canvas
    canvas = open_('Projects/Cabin board.canvas', '.h-canvas-node')
    r.state('canvas', canvas)
    def canvas_sel(p):
        canvas(p); p.locator('.h-canvas-node').first.click(); p.wait_for_selector('.h-canvas-selbar')
    r.state('canvas: selection bar', canvas_sel)
    def canvas_picker(p):
        canvas(p); p.locator('.h-canvas-toolbar button:has-text("Note"), .h-canvas-toolbar button[aria-label*="note" i]').first.click(); p.wait_for_selector('.h-canvas-picker')
    r.state('canvas: note picker', canvas_picker)

    # -- dialogs
    r.state('templates: gallery', lambda p: (note(p), p.evaluate("__hatch.set({ galleryOpen: true })"), p.wait_for_selector('.h-gallery-card')))
    r.state('templates: gallery, one picked', lambda p: (note(p), p.evaluate("__hatch.set({ galleryOpen: true })"), p.wait_for_selector('.h-gallery-card'), p.click('.h-gallery-card:has-text("Project board")'), p.wait_for_timeout(300)), scroll='.h-gallery, .h-gallery-body, .h-dialog')
    r.state('templates: picker', lambda p: (note(p), p.evaluate("__hatch.openTemplatePicker('new')"), p.wait_for_timeout(500)))
    r.state('import', lambda p: (note(p), p.evaluate("__hatch.set({ importOpen: true })"), p.wait_for_timeout(500)))
    def delete_dialog(p):
        note_menu(p); p.locator('[role=menuitem]:has-text("Delete note")').click(); p.wait_for_timeout(350)
    def undelete(p):
        # Later states open this note: put it back with the toast's Undo, or write it again if that is gone
        undo = p.locator('.h-toast button:has-text("Undo")')
        if undo.count(): undo.first.click()
        try: p.wait_for_function("__hatch.state.vault.has('Projects/Website refresh.md')", timeout=3000)
        except Exception: seed(p)
    r.state('toast: deleted note with undo', delete_dialog, after=undelete)
    def rename(p):
        sidebar(p); p.locator('.h-sidebar [role=treeitem]').nth(2).focus(); p.keyboard.press('F2'); p.wait_for_timeout(300)
    r.state('sidebar: renaming', rename)
    def toasts(p):
        note(p)
        p.evaluate("__hatch.notify('Saved a copy of this note to Projects/Website refresh (conflict 2026-11-29).md because it changed on another device', 'info')")
        p.evaluate("__hatch.notify('Could not reach the server. Your notes are safe on this device and will sync when you are back online.', 'error')")
        p.evaluate("__hatch.notify('Copied', 'info')")
        p.wait_for_selector('.h-toast')
    r.state('toasts', toasts)

    # -- settings
    r.state('settings: list', lambda p: (note(p), p.evaluate("__hatch.openSettings()"), p.wait_for_selector('.h-settings')))
    for tab in p.evaluate("(() => { __hatch.openSettings(); return new Promise((r) => setTimeout(() => { const ids = [...document.querySelectorAll('.h-settings-tab')].map((t) => t.dataset.tab || t.id.replace(/^.*tab-/, '') || t.textContent.trim()); __hatch.closeSettings(); r(ids) }, 300)) })()"):
        def settings(p, tab=tab):
            note(p); p.evaluate("__hatch.openSettings()"); p.wait_for_selector('.h-settings')
            t = p.locator(f'.h-settings-tab[data-tab="{tab}"], .h-settings-tab[id$="tab-{tab}"]').first
            if not t.count(): t = p.get_by_role('tab', name=tab, exact=True)
            t.click(); p.wait_for_timeout(600)
        r.state(f'settings: {tab}', settings, scroll='.h-settings-body')
    def studio(p):
        note(p); p.evaluate("__hatch.openSettings('themes')"); p.wait_for_selector('.h-make-theme')
        p.click('.h-make-theme'); p.wait_for_selector('.h-studio'); p.wait_for_timeout(300)
    r.state('theme studio', studio, scroll='.h-studio-controls, .h-studio-side, .h-studio')


def account_states(r):
    """Sign in, the account page, publishing and a live site. Only when the app was built against a server
    (VITE_HATCH_SERVER, as in scripts/check.sh). The plain local build skips these."""
    p = r.p
    if not p.evaluate("!!__hatch.accountClient"): return
    import time
    stamp = f'{int(time.time())}{r.vp}'
    signin = lambda p: (p.evaluate("__hatch.openSettings('account')"), p.wait_for_selector('.h-signin'))
    r.state('account: sign in', signin, scroll='.h-settings-body')
    def wrong(p):
        signin(p); p.fill('.h-signin input[type=email]', 'nobody@example.com'); p.fill('.h-signin input[type=password]', 'not the password')
        p.click('.h-signin button[type=submit]'); p.wait_for_selector('.h-signin .h-form-error')
    r.state('account: sign in, wrong password', wrong, scroll='.h-settings-body')
    r.state('account: create', lambda p: (signin(p), p.click('.h-signin button:has-text("Create an account")'), p.wait_for_timeout(200)), scroll='.h-settings-body')
    if not want('account') and not want('publish') and not want('sites popover'): return
    p.evaluate("([name, email]) => __hatch.signUp(name, email, 'correct horse battery')", ['Riley Shaw', f'riley{stamp}@example.com']); p.wait_for_timeout(800)
    r.state('account: signed in', lambda p: (p.evaluate("__hatch.openSettings('account')"), p.wait_for_selector('.h-settings-body'), p.wait_for_timeout(600)), scroll='.h-settings-body')
    form = lambda p: (p.evaluate("__hatch.openSettings('publish')"), p.wait_for_selector('.h-publish'), p.wait_for_timeout(300))
    r.state('publish: signed in', form, scroll='.h-settings-body')
    def published(p):
        form(p)
        if not p.locator('.h-publish-url').count():
            p.locator('.h-publish').get_by_label('Title', exact=True).fill('A site with quite a long name for a phone')
            p.get_by_role('radio', name='Blog').click()
            p.locator('.h-publish-folders label', has_text='Projects').locator('input').check()
            p.get_by_label('Address').fill(f'responsive-{stamp}')
            p.get_by_role('button', name='Publish', exact=True).click()
            p.wait_for_selector('.h-publish-url', timeout=30000)
        p.wait_for_timeout(400)
    r.state('publish: published', published, scroll='.h-settings-body')
    # the hosted site as the server sends it, and the server's own page for an address that isn't there
    def live(path):
        def go(p):
            published(p)
            url = p.locator('.h-publish-url a').get_attribute('href')
            p.goto(url.split('?')[0].rstrip('/') + '/' + path); p.wait_for_selector('body h1, body main'); p.wait_for_timeout(300)
        return go
    back = lambda p: (p.goto(BASE + '/?e2e'), p.wait_for_selector('.h-editor h1'))
    r.state('publish: live site', live(''), after=back)
    r.state('publish: live site, not found', live('nothing-here/'), after=back)
    def sites(p):
        p.evaluate("__hatch.open('Projects/Website refresh.md')"); p.wait_for_timeout(400)
        p.click('.h-sites-btn'); p.wait_for_selector('.h-sites'); p.wait_for_timeout(500)
    r.state('sites popover, with a site', sites)


def kit_states(r):
    p = r.p
    def kit(p):
        p.goto(BASE + '/?kit'); p.wait_for_selector('.h-kit'); p.wait_for_timeout(600)
    if want('kit'):
        try:
            kit(p)
            r.check('kit')
            total = p.evaluate("(() => { let el = document.querySelector('.h-kit'); while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; window.__sc = el && el !== document.body ? el : document.scrollingElement; return Math.ceil(window.__sc.scrollHeight / innerHeight) })()")
            for i in range(1, min(total, 40)):
                p.evaluate(f"window.__sc.scrollTop = {i} * innerHeight * 0.9"); p.wait_for_timeout(120)
                r.check(f'kit, part {i}')
        except Exception as e:
            setup_errors.append((r.vp, 'kit', str(e).split('\n')[0][:200]))


def build_sites():
    """One site of every kind, built by packages/publish from the content of scripts/sites-tour.py"""
    import base64, io, subprocess, tempfile
    here = os.path.dirname(os.path.abspath(__file__))
    src = open(os.path.join(here, 'sites-tour.py')).read()
    env = {'cover': lambda seed, w=1600, h=900: PNG}
    exec(src[src.index('BLOG = {'):src.index('# ---------------------------------------------------------------- run')], env)
    wide = NOTES['Wide things.md'].replace('![[Projects/Cabin.assets/site-sketch.png]]', '').replace('![[Website refresh#Tasks]]', '')
    b64 = lambda d: {k: base64.b64encode(v).decode() for k, v in d.items()}
    long_job = '---\nteam: Engineering and developer experience platform\nlocation: Remote (Europe, Middle East and Africa, or the Americas)\nemployment: Full-time\nsalary: €85,000 to €105,000 a year plus equity\n---\n# Senior staff software engineer, developer experience and internal platform tooling\n\nA long title.\n'
    sites = [
        {'name': 'blog', 'config': {'title': 'Field notes', 'kind': 'blog', 'folders': ['Blog'], 'hosted': 'fieldnotes', 'newsletter': True, 'url': 'https://fieldnotes.example.com/', 'author': 'Maya Chen'},
         'files': {**env['BLOG'], 'Blog/Posts/Wide things.md': '---\ndate: 2026-11-25\ntags: [tools, a-really-long-tag-name-that-goes-on, writing, engineering, habits]\n---\n' + wide.split('---\n', 2)[2]}, 'images': b64(env['BLOG_IMG'])},
        {'name': 'portfolio', 'config': {'title': 'Jun Park', 'kind': 'portfolio', 'folders': ['Portfolio']}, 'files': env['PORTFOLIO'], 'images': b64(env['PORT_IMG'])},
        {'name': 'personal', 'config': {'title': 'Jun Park', 'kind': 'portfolio', 'folders': ['Portfolio'], 'style': {'font': {'body': 'sans', 'headings': 'sans'}, 'size': 16, 'width': 640, 'header': 'plain', 'tagline': 'Designer', 'themeToggle': 'show', 'posts': 'columns', 'labels': 'heading', 'toc': 'rail', 'readingTime': 'show'}},
         'files': {**env['PORTFOLIO'], 'Portfolio/Posts/Wide things.md': '---\ndate: 2026-11-25\n---\n' + wide.split('---\n', 2)[2]}, 'images': b64(env['PORT_IMG'])},
        {'name': 'sections', 'config': {'title': 'Ana Reyes', 'kind': 'blog', 'folders': ['Posts', 'Projects'], 'home': 'index.md', 'style': {'font': {'body': 'sans', 'headings': 'sans'}, 'size': 16, 'width': 640, 'header': 'plain', 'hero': 'hide', 'posts': 'list', 'labels': 'heading', 'space': 0.8}},
         'files': {'index.md': '---\npublish: true\n---\n\n# Ana Reyes\n\nI build infrastructure and write about it.\n\n## Work\n\n```cards\nlook: list\nitems:\n  - title: Ledger\n    text: A small tool for tracking things.\n    link: \"[[Ledger]]\"\n```\n\n```posts\ntitle: Writing\n```\n', 'Projects/Ledger.md': '# Ledger\n\nA small tool.\n', 'Posts/First.md': '---\ndate: 2026-11-20\ndescription: A post with a description long enough to wrap onto a second line on a phone.\n---\n# A first post with a fairly long title\n\nText.\n', 'Posts/Second.md': '---\ndate: 2026-10-02\n---\n# Second post\n\nText.\n'}},
        {'name': 'docs', 'config': {'title': 'Larkspur', 'kind': 'docs', 'folders': ['Docs']},
         'files': {**env['DOCS'], 'Docs/Wide things.md': wide, 'Docs/Guides/Deep/A page with a very long name in the sidebar that has to wrap.md': '# A long page name\n\nText.\n'}},
        {'name': 'careers', 'config': {'title': 'Northwind careers', 'kind': 'careers', 'folders': ['Careers'], 'hosted': 'northwind-jobs'}, 'files': {**env['CAREERS'], 'Careers/Jobs/Long.md': long_job}},
        {'name': 'roadmap', 'config': {'title': 'Northwind', 'kind': 'roadmap', 'folders': ['Roadmap'], 'hosted': 'northwind-rm', 'ideas': True},
         'files': {**env['ROADMAP'], 'Roadmap/Items/Long.md': '---\nstatus: Planned\n---\n# A roadmap item with a long title that has to wrap onto several lines on a phone\n\nAnd a long description that goes on for a while, with an address: ' + LONG + '\n'}},
    ]
    tmp = tempfile.mkdtemp(prefix='hatch-sites-')
    json.dump({'sites': sites}, open(os.path.join(tmp, 'spec.json'), 'w'))
    done = subprocess.run(['npx', 'tsx', os.path.join(here, 'responsive-sites.ts'), os.path.join(tmp, 'spec.json'), os.path.join(tmp, 'out')], cwd=os.path.dirname(here), capture_output=True, text=True)
    if done.returncode:
        setup_errors.append(('all', 'sites', (done.stderr or done.stdout).strip().split('\n')[-1][:300]))
        return None
    return os.path.join(tmp, 'out')


# A small valid image, standing in for the covers the tour draws
PNG = bytes.fromhex('89504e470d0a1a0a0000000d49484452000000100000000908060000003b2aac320000001849444154789c63a8e859f09f12cc306ac0a8013d0bfe030076b87bc0e15842110000000049454e44ae426082')


# Phone layout on published sites, beyond things sticking out: what a reader sees as a broken page
SITE_LAYOUT = r"""(W) => {
  const out = []
  const desc = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '')
  const html = document.documentElement
  const main = document.querySelector('main')
  if (!main) return out
  // The left edge of the page's text: its first visible heading or paragraph
  const lead = [...main.querySelectorAll('h1, p')].find((el) => el.getBoundingClientRect().width > 40 && !el.closest('li, .hb-custom'))
  const left = lead ? lead.getBoundingClientRect().left : null
  // Post and project lists keep their text on the page's text edge (the row's hover fill reaches out past it), at every width
  for (const sel of ['ul.posts > li > a', 'ul.hb-cards.list .hb-card']) {
    const t = main.querySelector(sel)
    if (!t || left === null || !t.getClientRects().length) continue
    const x = t.getBoundingClientRect().left + parseFloat(getComputedStyle(t).paddingLeft)
    if (Math.abs(x - left) > 2) out.push({ kind: 'list-misaligned', el: sel, detail: `list text at ${Math.round(x)}px, page text at ${Math.round(left)}px` })
  }
  // Tables: every inner column line the same thickness, and every row line (cell borders plus any inset shadow standing in for one),
  // and every cell aligned the same way, so a wrapped cell doesn't sit higher than its neighbours
  const inset = (s, side) => [...s.boxShadow.matchAll(/(-?[\d.]+)px (-?[\d.]+)px 0px 0px inset/g)].reduce((n, m) => n + (side === 'r' ? Math.max(0, -m[1]) : side === 'l' ? Math.max(0, +m[1]) : side === 'b' ? Math.max(0, -m[2]) : Math.max(0, +m[2])), 0)
  for (const t of main.querySelectorAll('.prose table')) {
    if (!t.getClientRects().length) continue
    const collapse = getComputedStyle(t).borderCollapse === 'collapse'
    const join = (a, b) => (collapse ? Math.max(a, b) : a + b)
    const cols = new Set(), rowLines = new Set(), aligns = new Set()
    const rows = [...t.rows]
    rows.forEach((row, i) => [...row.cells].forEach((c, j) => {
      const s = getComputedStyle(c)
      aligns.add(s.verticalAlign)
      const next = row.cells[j + 1]
      if (next) { const n = getComputedStyle(next); cols.add(join(parseFloat(s.borderRightWidth), parseFloat(n.borderLeftWidth)) + inset(s, 'r') + inset(n, 'l')) }
      // the line under a header row may differ on purpose: compare the lines between rows of the same section
      const below = rows[i + 1] && rows[i + 1].parentElement === row.parentElement && rows[i + 1].cells[j]
      if (below) { const n = getComputedStyle(below); rowLines.add(join(parseFloat(s.borderBottomWidth), parseFloat(n.borderTopWidth)) + inset(s, 'b') + inset(n, 't')) }
    }))
    if (cols.size > 1) out.push({ kind: 'table-lines-uneven', el: 'table', detail: `column lines of ${[...cols].join(', ')}px` })
    if (rowLines.size > 1) out.push({ kind: 'table-lines-uneven', el: 'table', detail: `row lines of ${[...rowLines].join(', ')}px` })
    if (aligns.size > 1) out.push({ kind: 'table-cells-misaligned', el: 'table', detail: `cells aligned ${[...aligns].join(', ')}` })
  }
  if (W > 600) return out
  if (getComputedStyle(html).touchAction !== 'manipulation') out.push({ kind: 'double-tap-zoom', el: 'html', detail: `touch-action ${getComputedStyle(html).touchAction}` })
  const brand = document.querySelector('.top .brand')
  const nav = document.querySelector('.top nav')
  // The site title cut short while the header still has room for the rest of it
  if (brand && brand.scrollWidth > brand.clientWidth + 1) {
    const top = brand.closest('.top'), cs = getComputedStyle(top)
    // a nav stretches to fill the row, so count only what its links take
    const span = (c) => { const k = c.tagName === 'NAV' ? [...c.children].filter((l) => l.getClientRects().length) : []; return k.length ? k.at(-1).getBoundingClientRect().right - k[0].getBoundingClientRect().left : c.getBoundingClientRect().width }
    const used = [...top.children].filter((c) => c.getClientRects().length).reduce((n, c) => n + span(c), 0)
    const gaps = Math.max(0, [...top.children].filter((c) => c.getClientRects().length).length - 1) * (parseFloat(cs.columnGap) || 0)
    const room = top.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - used - gaps
    if (room >= brand.scrollWidth - brand.clientWidth) out.push({ kind: 'title-cut-short', el: '.brand', detail: `shows ${brand.clientWidth}px of ${brand.scrollWidth}px with ${Math.round(room)}px free` })
  }
  if (nav && brand && left !== null && nav.getBoundingClientRect().top >= brand.getBoundingClientRect().bottom - 1) {
    const a = nav.querySelector('a')
    if (a) {
      const text = a.getBoundingClientRect().left + parseFloat(getComputedStyle(a).paddingLeft)
      if (Math.abs(text - left) > 2) out.push({ kind: 'nav-misaligned', el: 'nav a', detail: `link text at ${Math.round(text)}px, page text at ${Math.round(left)}px` })
    }
  }
  for (const el of main.querySelectorAll('p, li')) {
    if (el.closest('pre, table, figure, .hb-custom, nav') || !el.getClientRects().length) continue
    const fs = parseFloat(getComputedStyle(el).fontSize)
    if (fs > 18.5) { out.push({ kind: 'text-too-big', el: desc(el), detail: `${fs}px` }); break }
    if (!el.matches('.prose > p:not([class]), .prose > :is(ul, ol):not([class]) > li')) continue
    if (fs < 14.5) { out.push({ kind: 'text-too-small', el: desc(el), detail: `${fs}px` }); break }
    const lh = parseFloat(getComputedStyle(el).lineHeight) / fs
    if (lh < 1.35 || lh > 1.9) { out.push({ kind: 'line-height-off', el: desc(el), detail: `line height ${lh.toFixed(2)}` }); break }
  }
  // The footer's rows all start on its left edge: nothing floats alone on the right of a row of its own
  const foot = document.querySelector('footer.foot')
  if (foot && foot.getClientRects().length) {
    const edge = foot.getBoundingClientRect().left + parseFloat(getComputedStyle(foot).paddingLeft)
    const items = [...foot.children].filter((el) => el.getClientRects().length && el.getBoundingClientRect().width > 0)
    const rows = new Map()
    for (const el of items) { const r = el.getBoundingClientRect(); const key = [...rows.keys()].find((t) => Math.abs(t - r.top) < 6) ?? r.top; rows.set(key, Math.min(rows.get(key) ?? Infinity, r.left)) }
    for (const x of rows.values()) if (Math.abs(x - edge) > 2) { out.push({ kind: 'footer-misaligned', el: 'footer', detail: `a row starts at ${Math.round(x)}px, the footer's edge is ${Math.round(edge)}px` }); break }
  }
  // Charts and diagrams drawn as pictures: shrunk too far on a phone, their words can't be read
  for (const img of main.querySelectorAll('img')) {
    // The picture's own pixel width: its width attribute (naturalWidth is scaled by srcset's sizes, and is 0 while it loads lazily)
    const natural = Number(img.getAttribute('width')) || img.naturalWidth || 0
    if (!/chart|graph|diagram|plot|table|benchmark/i.test(img.alt || '') || !natural || !img.getClientRects().length) continue
    const scale = img.getBoundingClientRect().width / natural
    if (natural >= 1000 && scale < 0.35) out.push({ kind: 'chart-image-too-small', el: 'img', detail: `"${img.alt.slice(0, 40)}" shown at ${Math.round(scale * 100)}% (use a chart block, or a taller picture for phones)` })
  }
  const h1 = main.querySelector('h1')
  if (h1 && h1.getClientRects().length && parseFloat(getComputedStyle(h1).fontSize) > 34.5) out.push({ kind: 'title-too-big', el: 'h1', detail: `${getComputedStyle(h1).fontSize}` })
  // Gaps between the blocks of the page, in reading order
  const blocks = [...main.querySelectorAll(':scope > *, :scope > * > *, .prose > *')].filter((el) => el.getClientRects().length && getComputedStyle(el).position === 'static' && el.getBoundingClientRect().height > 0)
  blocks.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
  let bottom = null, prev = null
  for (const el of blocks) {
    const r = el.getBoundingClientRect()
    if (prev && (prev.contains(el) || el.contains(prev))) { bottom = Math.max(bottom, r.bottom); continue }
    if (bottom !== null && r.top - bottom > 96) { out.push({ kind: 'big-gap', el: desc(el), detail: `${Math.round(r.top - bottom)}px above it` }); break }
    bottom = bottom === null ? r.bottom : Math.max(bottom, r.bottom); prev = el
  }
  return out
}"""


def site_layout(r, name):
    """SITE_LAYOUT on the page as it is, added to the failures like the other checks"""
    for f in r.p.evaluate(SITE_LAYOUT, r.size[0]):
        failures.append((r.vp, name, f['kind'], f['el'], f['detail']))


def site_states(b, out, vp, w, h, touch=True, firefox=False):
    """Published sites as static pages. Pages the server makes (password, subscribe and apply replies) aren't covered."""
    if not out: return
    opts = {'viewport': {'width': w, 'height': h}, 'device_scale_factor': 2, 'has_touch': touch}
    if not firefox: opts['is_mobile'] = touch and w < 1000
    ctx = b.new_context(**opts)
    p = ctx.new_page()
    r = Run(p, vp, (w, h))
    tags = 0
    for f in sorted(json.load(open(os.path.join(out, 'pages.json')))):
        name = 'site: ' + f.replace('/index.html', '')
        if not want(name): continue
        # one tag page stands for the rest: they share a layout
        if '/tags/' in f:
            tags += 1
            if tags > 1: continue
        try:
            path = os.path.join(out, f)
            # A 404 page is anchored at the host's root (<base href="/">), which on disk is the disk's root: point it at the site's folder
            if f.endswith('404.html'):
                html = open(path).read()
                path = os.path.join(os.path.dirname(path), '404-on-disk.html')
                open(path, 'w').write(re.sub(r'<base href="[^"]*">', f'<base href="file://{os.path.dirname(os.path.join(out, f))}/">', html, count=1))
            p.goto('file://' + path)
            r.check(name, settle=150)
            site_layout(r, name)
            total = p.evaluate(f"Math.ceil(document.documentElement.scrollHeight / {h})")
            for i in range(1, min(total, 16)):
                p.evaluate(f"scrollTo({{ top: {i} * {h} * 0.9, behavior: 'instant' }})"); r.check(f'{name}, part {i}', settle=60)
            # A tap on a heading leaves it hovered: whatever that shows (an anchor link) must stay on screen too
            head = p.locator('.prose :is(h2,h3)').first
            if head.count() and head.is_visible():
                p.evaluate("scrollTo(0, 0)"); head.scroll_into_view_if_needed(); head.hover(); r.check(f'{name}, heading hovered', settle=60)
            menu = p.locator('.nav-toggle, .menu-toggle, [aria-controls][aria-expanded=false]').first
            if menu.count() and menu.is_visible():
                p.evaluate("scrollTo(0, 0)"); menu.click(); r.check(f'{name}, menu open')
        except Exception as e:
            setup_errors.append((vp, name, str(e).split('\n')[0][:200]))
    ctx.close()


def main():
    with sync_playwright() as pw:
        b = launch(pw, args=['--no-sandbox'])
        sites = build_sites() if not ONLY or any('site' in o for o in ONLY) else None
        for vp, w, h in VIEWPORTS:
            if SIZES and vp not in SIZES: continue
            print(f'{vp}: sites', file=sys.stderr, flush=True)
            site_states(b, sites, vp, w, h)
            if ONLY == ['site']: continue
            ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True)
            p = ctx.new_page()
            p.set_default_timeout(8000)
            p.on('pageerror', lambda e, vp=vp: setup_errors.append((vp, 'page error', str(e).split('\n')[0][:300])))
            p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1')
            seed(p)
            r = Run(p, vp, (w, h))
            app_states(r)
            account_states(r)
            kit_states(r)
            ctx.close()
        b.close()

    by_state = {}
    for vp, name, kind, el, detail in failures:
        name = re.sub(r', part \d+$', '', name)
        by_state.setdefault((name, kind, el.split(' "')[0]), []).append((vp, detail, el))
    for (name, kind, _), hits in sorted(by_state.items()):
        vps = ','.join(dict.fromkeys(v for v, _, _ in hits))
        print(f'FAIL {name} [{kind}] {hits[0][2]}: {hits[0][1]} @ {vps}')
    for vp, name, err in setup_errors:
        print(f'FAIL could not open "{name}" at {vp}: {err}')
    print(f'{len(counts)} states checked')
    if failures or setup_errors:
        print(f'{len(by_state)} problems, {len(setup_errors)} states not reached: failed')
        sys.exit(1)
    print('all passed')


# scripts/device-check.py imports the states and checks above without running them
if __name__ == '__main__':
    main()
