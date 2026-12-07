// The Markdown pane under a demo editor: what getMarkdown() returns right now,
// with the lines that differ from the text the editor was given marked.

/** Which lines of `b` are not in `a`, by a longest common subsequence of lines */
export function changedLines(a: string, b: string): Set<number> {
  const x = a.split('\n')
  const y = b.split('\n')
  const n = x.length
  const m = y.length
  // Lengths of the common subsequence of x[i..] and y[j..]
  const len: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i]![j] = x[i] === y[j] ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!)
  const out = new Set<number>()
  let i = 0
  let j = 0
  while (j < m) {
    if (i < n && x[i] === y[j]) {
      i++
      j++
    } else if (i < n && len[i + 1]![j]! >= len[i]![j + 1]!) i++
    else out.add(j++)
  }
  return out
}

/** Lines of `a` the new text no longer has */
export function removedLines(a: string, b: string): number {
  const kept = a.split('\n').length - (b.split('\n').length - changedLines(a, b).size)
  return Math.max(0, kept)
}

export interface SourcePane {
  update(markdown: string): void
}

/** The pane: a header with a count of changed lines, then the Markdown, one row per line */
export function sourcePane(host: HTMLElement, original: string): SourcePane {
  const head = document.createElement('div')
  head.className = 'pane-head'
  const label = document.createElement('span')
  label.textContent = 'getMarkdown()'
  const count = document.createElement('span')
  count.className = 'pane-count'
  count.setAttribute('aria-live', 'polite')
  head.append(label, count)
  const pre = document.createElement('pre')
  pre.className = 'pane-source'
  pre.tabIndex = 0
  pre.setAttribute('aria-label', 'The Markdown the editor returns')
  host.append(head, pre)

  let last = ''
  return {
    update(markdown) {
      if (markdown === last) return
      last = markdown
      const changed = changedLines(original, markdown)
      const gone = removedLines(original, markdown)
      pre.replaceChildren(
        ...markdown.split('\n').map((line, i) => {
          const row = document.createElement('span')
          row.className = changed.has(i) ? 'line is-changed' : 'line'
          row.textContent = `${line}\n`
          return row
        }),
      )
      // A rewritten line is one added and one removed: count it once
      const n = Math.max(changed.size, gone)
      count.textContent = n === 0 ? 'Same bytes as the input' : `${n} line${n === 1 ? '' : 's'} changed`
      count.classList.toggle('is-changed', n > 0)
    },
  }
}
