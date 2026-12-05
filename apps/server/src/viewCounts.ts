/**
 * View counts on published pages (a site's `style.views`). The builder leaves
 * an empty mark wherever a count goes (packages/publish/src/viewCounts.ts:
 * the mark and the words here copy it, change both together), and pages are
 * filled in here as they're sent, from the counts analytics already keeps.
 * The numbers are in the HTML from the start, so nothing moves.
 *
 * Only sites whose owner's plan has analytics are counted. On other sites,
 * and on pages with no views yet, a mark stays empty and the page shows
 * nothing there.
 */

const MARK = /<span class="views" data-views="([^"]*)"><\/span>/g

const words = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'view' : 'views'}`
const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** Does this page have marks to fill. Cheap: a byte search, no decoding */
export const hasViewMarks = (data: Buffer) => data.includes('data-views="')

/** Fill a page's marks from its site's counts. Returns the page and a short tag for its ETag, which changes when the numbers do */
export function fillViewCounts(data: Buffer, counts: ReadonlyMap<string, number>): { data: Buffer; tag: string } {
  let sum = 0
  const html = data.toString().replace(MARK, (mark, path: string) => {
    const n = counts.get(unesc(path))
    if (!n) return mark
    sum = (sum * 31 + n) % 2_147_483_647
    return `<span class="views" data-views="${path}">${words(n)}</span>`
  })
  return { data: Buffer.from(html), tag: sum.toString(36) }
}
