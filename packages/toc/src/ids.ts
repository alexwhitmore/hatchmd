import { headingId } from '@hatch/markdown'

/**
 * The id for a heading with this text on a page whose ids so far are counted
 * in `seen`: its slug, then `-1`, `-2` for repeats. The editor, published
 * sites and #links all number repeats this way, so a link made in one place
 * lands on the same heading in another.
 */
export function uniqueHeadingId(text: string, seen: Map<string, number>): string {
  const base = headingId(text)
  const n = seen.get(base) ?? 0
  seen.set(base, n + 1)
  return n ? `${base}-${n}` : base
}

/** Hands out heading ids for one page, in page order (see `uniqueHeadingId`) */
export function headingIds(): (text: string) => string {
  const seen = new Map<string, number>()
  return (text) => uniqueHeadingId(text, seen)
}
