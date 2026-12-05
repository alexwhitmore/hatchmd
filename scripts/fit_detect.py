"""Finds controls and text that don't fit their space. Shared by scripts/fit-check.py
(desktop, with the sidebar and panel at their narrowest) and scripts/responsive-check.py (phones).

- wrapped-label: a button, tab, badge or menu item whose label breaks onto a second line.
  Labels stay on one line; the text beside them wraps instead. A control that is meant to hold
  a paragraph (a card, a suggestion) opts out with data-wrap on itself or a parent.
- clipped-text: text cut off by a box that hides overflow, with no ellipsis to say there's more.
- tight-nested: an icon button inside a row that fills the row's hover area edge to edge.
  It should sit inside the row with room around it.
- squeezed: a control squashed narrower than its own label (its text runs out of it).
- long-tip: a tooltip or hint (data-tip, or an icon button's name) too long for the tooltip's one
  line, so it would be cut off or wrap. Shorten it, or split it between the parts it's about.
  Names shown in full with data-tip-cut may wrap, so they aren't checked.
- off-column: page text that starts left of the page's own heading, so it sits outside the
  page's padding instead of in its column. The heading row's left edge (its icon, when it has
  one) is the column. Something meant to run edge to edge opts out with data-bleed.
"""

# Run in the page with page.evaluate(FIT, {"width": w, "height": h}). Returns [{kind, el, detail, n}]
FIT = r"""
(opts) => {
  const out = []
  const desc = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.') : ''
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)
    const up = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className.trim().split(/\s+/)[0] : ''
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (up ? ' in .' + up : '') + (label ? ' "' + label + '"' : '')
  }
  const push = (kind, el, detail) => out.push({ kind, el: desc(el), detail })
  const de = document.documentElement
  const styles = new WeakMap()
  const cs = (el) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s) } return s }
  const W = opts.width || innerWidth, H = opts.height || innerHeight
  const hidden = (el, opacity = true) => {
    for (let e = el; e && e !== de; e = e.parentElement) {
      const s = cs(e)
      if (s.visibility === 'hidden' || s.display === 'none' || (opacity && s.opacity === '0')) return true
      if (s.position === 'absolute' && (s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') && e.offsetWidth <= 2) return true
    }
    return false
  }
  const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.left < W && r.bottom > 0 && r.top < H
  // Lines a text node takes: rects whose tops differ by more than half a line
  const lines = (node, lh) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const tops = []
    for (const q of range.getClientRects()) if (q.width > 0.5 && !tops.some((t) => Math.abs(t - q.top) < lh / 2)) tops.push(q.top)
    return tops.length
  }
  // The shared controls whose label is one line. Rows, chips and cards that show content (a note's
  // name, a tag, a property's value) may wrap like the text they hold
  const SINGLE = '.h-btn, .h-ghost-btn, .h-icon-btn, .h-linkbtn, .h-badge, .h-segmented button, .h-toast-action, .h-switch, [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]'
  const ROW = '[role=treeitem], [role=option], .h-row, .h-tree-row, tr, .h-menu-item'

  for (const el of document.querySelectorAll(SINGLE)) {
    const r = el.getBoundingClientRect()
    if (!onScreen(r) || hidden(el) || el.closest('[data-wrap], .h-editor .ProseMirror, svg')) continue
    const s = cs(el)
    // wrapped-label: any text inside the control (not inside a nested block of its own, like a hint line) on two lines
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      // text kept for screen readers only isn't on screen
      if (!n.textContent.trim() || hidden(n.parentElement)) continue
      const host = n.parentElement
      const hs = cs(host)
      // a line of its own on purpose: a description under a card's title wraps like any paragraph
      let block = false
      // (a flex item in a row is still on the label's line, so it counts)
      for (let e = host; e && e !== el; e = e.parentElement) {
        const d = cs(e).display, ps = cs(e.parentElement)
        const inRow = /flex/.test(ps.display) && ps.flexDirection.startsWith('row')
        if (!d.startsWith('inline') && d !== 'contents' && !inRow) { block = true; break }
      }
      if (block) continue
      const lh = parseFloat(hs.lineHeight) || parseFloat(hs.fontSize) * 1.3
      if (lines(n, lh) > 1) { push('wrapped-label', el, `label on ${lines(n, lh)} lines at ${Math.round(r.width)}px wide`); break }
    }
    // squeezed: the label is wider than the control, so it spills out of it (an ellipsis is fine)
    if (s.textOverflow !== 'ellipsis') {
      let far = 0
      const w2 = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = w2.nextNode(); n; n = w2.nextNode()) {
        if (!n.textContent.trim() || cs(n.parentElement).textOverflow === 'ellipsis' || hidden(n.parentElement)) continue
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const q of range.getClientRects()) far = Math.max(far, q.right - r.right, r.left - q.left)
      }
      if (far > 1) push('squeezed', el, `label runs ${Math.round(far)}px out of it`)
    }
  }

  // clipped-text: a box that hides overflow, holds text directly, and cuts it with no ellipsis
  for (const el of document.querySelectorAll('body *')) {
    const s = cs(el)
    if (!/hidden|clip/.test(s.overflowX) || s.textOverflow === 'ellipsis') continue
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const r = el.getBoundingClientRect()
    if (!onScreen(r) || hidden(el) || el.closest('[data-wrap], .h-editor .ProseMirror, svg, .h-canvas-node, pre, code, .hb-chart, table')) continue
    let far = 0
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const q of range.getClientRects()) far = Math.max(far, q.right - (r.left + el.clientLeft + el.clientWidth))
    }
    if (far > 1) push('clipped-text', el, `text cut ${Math.round(far)}px with no ellipsis`)
  }

  // tight-nested: an icon button that fills its row's hover area. Checked even while the button
  // waits for a hover to show, since that's when people see it
  for (const btn of document.querySelectorAll('.h-icon-btn')) {
    const row = btn.parentElement && btn.parentElement.closest(ROW)
    if (!row || hidden(btn, false) || hidden(row)) continue
    const br = btn.getBoundingClientRect()
    if (!onScreen(br)) continue
    // the hover area is the row, or a ::before drawn inside it
    let a = row.getBoundingClientRect()
    const before = getComputedStyle(row, '::before')
    if (before.content !== 'none' && before.position === 'absolute') {
      const n = (x) => parseFloat(x) || 0
      a = { top: a.top + n(before.top), bottom: a.bottom - n(before.bottom), left: a.left + n(before.left), right: a.right - n(before.right) }
    }
    const room = Math.min(br.top - a.top, a.bottom - br.bottom)
    // only buttons that sit in the row's height (a row that grows to hold a block of controls is fine)
    if (a.bottom - a.top > 48) continue
    if (room < 2.5) push('tight-nested', btn, `${Math.round(room)}px above or below it inside ${desc(row).split(' "')[0]}`)
  }

  // long-tip: every tooltip on the screen, measured in the real tooltip's style, including ones
  // that wait for a hover (a picture's hint, a row's buttons)
  const probe = document.createElement('div')
  probe.className = 'h-tooltip'
  probe.style.visibility = 'hidden'
  probe.setAttribute('aria-hidden', 'true')
  const probeText = document.createElement('span')
  probe.append(probeText)
  document.body.append(probe)
  const seenTips = new Set()
  for (const el of document.querySelectorAll('[data-tip], .h-icon-btn, .h-swatch')) {
    const text = (el.getAttribute('data-tip') ?? el.getAttribute('aria-label') ?? '').trim()
    if (!text || seenTips.has(text) || el.hasAttribute('data-tip-cut') || hidden(el, false) || !onScreen(el.getBoundingClientRect())) continue
    seenTips.add(text)
    probeText.textContent = text
    if (probeText.scrollWidth > probeText.clientWidth + 1) push('long-tip', el, `tooltip "${text.slice(0, 40)}${text.length > 40 ? '…' : ''}" is ${probeText.scrollWidth}px, wider than the tooltip's ${probeText.clientWidth}px`)
  }
  probe.remove()

  // off-column: the page's text lines up with its heading, never further left
  const main = document.querySelector('main.h-main')
  // The canvas places its cards anywhere, so it has no column
  const OUTSIDE = '.h-canvas, .h-topbar, .h-statusbar, dialog, .h-menu, .h-popover, .h-peek, [data-bleed], [role=tooltip]'
  const head = main && [...main.querySelectorAll('h1')].find((h) => !h.closest(OUTSIDE) && !hidden(h) && onScreen(h.getBoundingClientRect()))
  if (head) {
    const row = head.parentElement
    const flex = row && /flex|grid/.test(cs(row).display) && row !== main
    const range = document.createRange()
    range.selectNodeContents(head)
    const col = flex ? row.firstElementChild.getBoundingClientRect().left : (range.getClientRects()[0] || head.getBoundingClientRect()).left
    const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement
      if (!el || !n.textContent.trim() || el.closest(OUTSIDE) || hidden(el)) continue
      // text scrolled sideways (a wide table) starts wherever the scroll put it
      let scrolled = false
      for (let e = el; e && e !== main; e = e.parentElement) if (e.scrollLeft > 0) { scrolled = true; break }
      if (scrolled) continue
      range.selectNodeContents(n)
      const r = range.getClientRects()[0]
      if (!r || !onScreen(r)) continue
      if (r.left < col - 2) push('off-column', el, `starts ${Math.round(col - r.left)}px left of the page heading`)
    }
  }

  const uniq = new Map()
  for (const o of out) { const k = o.kind + '|' + o.el.replace(/ ".*$/, ''); if (!uniq.has(k)) uniq.set(k, { ...o, n: 1 }); else uniq.get(k).n++ }
  return [...uniq.values()]
}
"""
