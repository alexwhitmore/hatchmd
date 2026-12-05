import { fold } from './tokens.ts'

/**
 * A short piece of `text` around the first of `words` it holds, on one line.
 * Words are matched as folded prefixes, the way search matches them.
 */
export function snippet(text: string, words: string[], size = 140): string {
  const low = fold(text)
  // fold keeps the length for almost all text. When it doesn't (some ligatures), positions are a guess
  const same = low.length === text.length
  let at = -1
  for (const w of words) {
    if (!w) continue
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u')
    const m = re.exec(low)
    if (m && (at === -1 || m.index < at)) at = m.index + (m[0].length - w.length)
  }
  if (at === -1 || !same) return text.slice(0, size).replace(/\s+/g, ' ').trim()
  const start = Math.max(0, at - 40)
  return (
    (start > 0 ? '…' : '') +
    text
      .slice(start, start + size)
      .replace(/\s+/g, ' ')
      .trim()
  )
}
