/**
 * Nested fields on an API reference page fold away, as Scalar and Mintlify show them: an object's fields sit under a
 * "3 fields" toggle, so a long response reads as its top level first. Works on the page's own HTML, without a script
 */

const TAG = /<(\/?)(ul|li)\b[^>]*>/g

/** The page with every list inside a field's row folded under a toggle. Only the text between `from` and `to` changes */
export function collapseFields(html: string, from = 0, to = html.length): string {
  const part = html.slice(from, to)
  const stack: { tag: 'ul' | 'li'; at: number; items: number; shapes: number; nested: boolean }[] = []
  const wraps: { open: number; close: number; label: string }[] = []
  for (const m of part.matchAll(TAG)) {
    const tag = m[2] as 'ul' | 'li'
    if (!m[1]) {
      const parent = stack.at(-1)
      if (tag === 'li' && parent?.tag === 'ul') {
        parent.items++
        if (/^\s*One of:/.test(part.slice(m.index + m[0].length, m.index + m[0].length + 40))) parent.shapes++
      }
      stack.push({ tag, at: m.index, items: 0, shapes: 0, nested: tag === 'ul' && parent?.tag === 'li' })
      continue
    }
    // Close back to the matching tag; the HTML is the site's own, so this only guards against a stray one
    let top = stack.pop()
    while (top && top.tag !== tag) top = stack.pop()
    if (top?.tag === 'ul' && top.nested && top.items) {
      const n = top.shapes === top.items ? top.items : top.items - top.shapes
      wraps.push({ open: top.at, close: m.index + m[0].length, label: top.shapes === top.items ? `${n} shapes` : `${n} field${n === 1 ? '' : 's'}` })
    }
  }
  if (!wraps.length) return html
  const edits = wraps.flatMap((w) => [
    { at: w.open, text: `<details class="api-fields"><summary><span class="api-show">Show ${w.label}</span><span class="api-hide">Hide ${w.label}</span></summary>` },
    { at: w.close, text: '</details>' },
  ])
  // Later positions first, so earlier ones stay put; at one spot a close goes in before the next open
  edits.sort((a, b) => b.at - a.at || (a.text === '</details>' ? 1 : -1))
  let out = part
  for (const e of edits) out = out.slice(0, e.at) + e.text + out.slice(e.at)
  return html.slice(0, from) + out + html.slice(to)
}
