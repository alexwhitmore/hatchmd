import { fold, isCjk } from './tokens.ts'

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/

/**
 * A short piece of `text` on one line, from the line that holds the most of
 * `words`, around the first of them in it: a note of many bullets shows the
 * bullet that answers, not the first line that shares a word. Words are
 * matched as folded prefixes, the way search matches them, and a word that
 * starts with another of them counts as that one ("deploy" and "deployed"
 * are one word, not two).
 */
export function snippet(text: string, words: string[], size = 140): string {
  const low = fold(text)
  // fold keeps the length for almost all text. When it doesn't (some ligatures), positions are a guess
  const same = low.length === text.length
  const list = [...new Set(words.filter(Boolean))].toSorted((a, b) => a.length - b.length)
  const roots = list.filter((w, i) => !list.slice(0, i).some((r) => w.startsWith(r)))
  // Chinese and Japanese words can start anywhere: there are no spaces to start them
  const res = roots.map((w) => ({ w, re: new RegExp(`${isCjk(w) ? '' : '(?:^|[^\\p{L}\\p{N}])'}${escape(w)}`, 'u') }))
  // Most different words first, then most matches: "kept" once loses to "post" twice
  let best = { from: 0, to: low.length, count: 0 }
  let from = 0
  for (const line of low.split('\n')) {
    let count = 0
    for (const r of res) {
      const n = line.match(new RegExp(r.re.source, 'gu'))?.length ?? 0
      if (n) count += 100 + Math.min(n, 9)
    }
    if (count > best.count) best = { from, to: from + line.length, count }
    from += line.length + 1
  }
  let at = -1
  if (best.count) {
    const line = low.slice(best.from, best.to)
    for (const { w, re } of res) {
      const m = re.exec(line)
      // Past whatever came before the word, however many code units it takes
      const pos = m ? m.index + m[0].length - w.length : -1
      if (m && (at === -1 || pos < at)) at = pos
    }
    if (at !== -1) at += best.from
  }
  if (at === -1 || !same) return text.slice(0, size).replace(/\s+/g, ' ').trim()
  // Start at the line when the match is near its start, so a bullet reads whole, without its marker
  const whole = at - best.from <= 40
  const start = whole ? best.from : Math.max(best.from, at - 40)
  const piece = text.slice(start, start + size)
  return (whole ? '' : '…') + (whole ? piece.replace(BULLET, '') : piece).replace(/\s+/g, ' ').trim()
}
