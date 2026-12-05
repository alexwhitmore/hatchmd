import { matchLines } from './lcs.ts'

/** A line diff for showing how a note changed between two versions. */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }

/** Which lines stayed, went and came, by the shortest edit (Myers, see lcs.ts) */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n')
  const y = b.split('\n')
  const at = matchLines(x, y)
  // Too different to compare in reasonable time (a huge note rewritten): shown as a plain replace
  if (!at) return [...x.map((text) => ({ kind: 'del' as const, text })), ...y.map((text) => ({ kind: 'add' as const, text }))]
  const out: DiffLine[] = []
  let j = 0
  for (let i = 0; i < x.length; i++) {
    const to = at[i]!
    if (to < 0) {
      out.push({ kind: 'del', text: x[i]! })
      continue
    }
    while (j < to) out.push({ kind: 'add', text: y[j++]! })
    out.push({ kind: 'same', text: x[i]! })
    j++
  }
  while (j < y.length) out.push({ kind: 'add', text: y[j++]! })
  return out
}

/** Keep only changes and a few lines around them; long runs of unchanged lines fold away. */
export function foldDiff(lines: DiffLine[], context = 3): (DiffLine | { kind: 'fold'; count: number })[] {
  const keep = new Uint8Array(lines.length)
  lines.forEach((l, i) => {
    if (l.kind === 'same') return
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = 1
  })
  const out: (DiffLine | { kind: 'fold'; count: number })[] = []
  let skipped = 0
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (skipped) out.push({ kind: 'fold', count: skipped })
      skipped = 0
      out.push(l)
    } else skipped++
  })
  if (skipped) out.push({ kind: 'fold', count: skipped })
  return out
}

/** Word-level changes inside one changed line, for highlighting what moved within a paragraph */
export function diffWords(a: string, b: string): { kind: 'same' | 'add' | 'del'; text: string }[] {
  const tok = (s: string) => s.split(/(\s+)/).filter(Boolean)
  const lines = diffLines(tok(a).join('\n'), tok(b).join('\n'))
  // Merge neighbours of the same kind back into runs
  const out: { kind: 'same' | 'add' | 'del'; text: string }[] = []
  for (const l of lines) {
    const last = out[out.length - 1]
    if (last && last.kind === l.kind) last.text += l.text
    else out.push({ ...l })
  }
  return out
}
