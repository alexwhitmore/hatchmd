/**
 * Labels along a chart's bottom axis: dates written short (Dec 1, not
 * 2026-12-01), and only as many labels as fit side by side.
 *
 * A chart is drawn in a fixed box (its viewBox) and scaled to its width, so a
 * label and the room it has grow and shrink together. Its words are drawn at a
 * set size for each range of chart widths (a bucket, see `CHART_BUCKETS`),
 * and in one bucket the label's width and its band's width stay in the same
 * proportion. So which labels fit can be worked out here, for every bucket,
 * and the CSS hides the rest with a container query. Used by the chart
 * component (render.ts) and the collection chart view (bases/Chart.tsx)
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?)?$/
const MONTH = /^(\d{4})-(\d{2})$/

/**
 * Dates said the way people read them. Days (2026-11-30) read Nov 30 on the
 * axis, and Nov 30, 2026 in tooltips and the table screen readers get. Days
 * across more than one year name the year where it starts. Months (2026-11)
 * read Nov, or Nov 2026 across years. Other labels (Empty, Total) stay as
 * written
 */
export function dateLabels(labels: readonly string[]): { axis: string[]; full: string[] } {
  const parsed = labels.map((l) => {
    const t = l.trim()
    const m = DAY.exec(t) ?? MONTH.exec(t)
    if (!m) return null
    const y = Number(m[1])
    const mo = Number(m[2])
    const d = m[3] === undefined ? 0 : Number(m[3])
    return mo < 1 || mo > 12 || (m[3] !== undefined && (d < 1 || d > 31)) ? null : { y, m: mo - 1, d }
  })
  const years = new Set(parsed.flatMap((p) => (p ? [p.y] : []))).size > 1
  // Across years, the year shows on the first date and wherever a new one starts: Dec 30, 2025, Dec 31, Jan 1, 2026
  let year = NaN
  const withYear = parsed.map((p) => {
    if (!p) return false
    const shows = years && p.y !== year
    year = p.y
    return shows
  })
  return {
    axis: parsed.map((p, i) => (!p ? labels[i]! : p.d ? `${MONTHS[p.m]} ${p.d}${withYear[i] ? `, ${p.y}` : ''}` : `${MONTHS[p.m]}${withYear[i] ? ` ${p.y}` : ''}`)),
    full: parsed.map((p, i) => (!p ? labels[i]! : p.d ? `${MONTHS[p.m]} ${p.d}, ${p.y}` : `${MONTHS_LONG[p.m]} ${p.y}`)),
  }
}

/**
 * About how wide a label is drawn, in the same units as its font size. On the
 * wide side of real UI fonts (system-ui, Inter, DejaVu Sans), so a label said
 * to fit does
 */
export function labelWidth(text: string, size: number): number {
  let em = 0
  for (const ch of text) {
    if (/[ilj.,:;'’!|I]/.test(ch)) em += 0.32
    else if (ch === ' ') em += 0.32
    else if (/[mwMW@%]/.test(ch)) em += 0.95
    else if (/[0-9]/.test(ch)) em += 0.64
    else if (/[A-Z]/.test(ch)) em += 0.72
    else if (/[a-z]/.test(ch)) em += 0.58
    else if (ch.charCodeAt(0) > 0x2e80) em += 1.05
    else em += 0.66
  }
  return em * size
}

/** One range of chart widths: from `min` CSS pixels wide, its words are drawn `size` units tall in a drawing `box` units wide */
export type ChartBucket = { min: number; size: number; box: number }

/**
 * The chart component's ranges. Under 900 px it shows its 600-wide drawing,
 * from 900 px a 1100-wide one (so a full-width note's chart doesn't grow
 * tall). Each size keeps the words between about 10 and 13 px on screen
 */
export const CHART_BUCKETS: readonly ChartBucket[] = [
  { min: 0, size: 24, box: 600 },
  { min: 280, size: 22, box: 600 },
  { min: 330, size: 19, box: 600 },
  { min: 400, size: 16.5, box: 600 },
  { min: 480, size: 14, box: 600 },
  { min: 560, size: 12, box: 600 },
  { min: 680, size: 10, box: 600 },
  { min: 800, size: 8.5, box: 600 },
  { min: 900, size: 13, box: 1100 },
  { min: 1100, size: 11, box: 1100 },
  { min: 1500, size: 9, box: 1100 },
]

/** Room left between two labels, as a share of their font size */
const GAP = 1

/**
 * For each bucket, every how many labels one is shown so none touch: 1 shows
 * all, 2 every other one. Counted from the last label, so the newest keeps its
 * label. `band` is how wide each label's slot is, in drawing units
 */
export function labelSteps(labels: readonly string[], buckets: readonly ChartBucket[], band: (box: number) => number): number[] {
  return buckets.map((b) => {
    const room = band(b.box)
    const widest = labels.reduce((a, l) => Math.max(a, labelWidth(l, b.size)), 0)
    const need = widest + GAP * b.size
    let step = Math.max(1, Math.ceil(need / Math.max(room, 1e-6)))
    // Steps that divide nicely (1, 2, 3, 4, 5, 6, 8, 10, 12...) so labels fall on a pattern people read as regular
    while (step > 6 && step % 2) step++
    return step
  })
}

/** Container queries, one per bucket: `words` sizes the words for it, and labels marked for it (`hb-xh3`) inside `scope` are hidden */
export function bucketCss(scope: string, buckets: readonly ChartBucket[], words: (b: ChartBucket) => string): string {
  return buckets
    .map((b, k) => {
      const next = buckets[k + 1]
      const range = [b.min ? `(min-width: ${b.min}px)` : '', next ? `(max-width: ${next.min - 0.02}px)` : ''].filter(Boolean).join(' and ')
      return `@container ${range} { ${words(b)} ${scope} .hb-xh${k} { display: none; } }`
    })
    .join('\n')
}

/**
 * The collection chart view's ranges (packages/app bases/Chart.tsx, drawn 720
 * wide). Its CSS is written by hand in styles/27-bases.css, in em of the
 * drawing's 11px (--h-text-xs: 27.5 is 2.5em), and a test keeps the two the same
 */
export const BASES_CHART_BUCKETS: readonly ChartBucket[] = [
  { min: 0, size: 27.5, box: 720 },
  { min: 300, size: 24.2, box: 720 },
  { min: 360, size: 20.9, box: 720 },
  { min: 420, size: 18.7, box: 720 },
  { min: 470, size: 16.5, box: 720 },
  { min: 520, size: 15.4, box: 720 },
  { min: 580, size: 14.3, box: 720 },
  { min: 650, size: 13.2, box: 720 },
  { min: 720, size: 12.1, box: 720 },
  { min: 800, size: 11, box: 720 },
  { min: 900, size: 9.9, box: 720 },
  { min: 1100, size: 7.7, box: 720 },
]

/** A label cut with … to fit `room` at `size`, at a word's end when that keeps most of it. Null when not even three letters fit */
export function cutToFit(text: string, room: number, size: number): string | null {
  if (labelWidth(text, size) <= room) return text
  // Whole characters (an emoji or accented letter isn't split): the segmenter where there is one
  const chars = typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(text), (g) => g.segment) : text.split('')
  let n = chars.length - 1
  while (n >= 3 && labelWidth(`${chars.slice(0, n).join('').trimEnd()}…`, size) > room) n--
  if (n < 3) return null
  const cut = chars.slice(0, n).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space >= n * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** Dates, times and numbers can skip labels (a reader fills in Dec 3 between Dec 2 and Dec 4). Names can't */
const SKIPPABLE = /^(?:[A-Z][a-z]{2}(?: \d{1,2})?(?:,? \d{4})?|[A-Z][a-z]{2} '\d{2}|\d{1,2}:\d{2}|[-−$€£]?[\d.,]+[%kKMB]?|Q[1-4](?: \d{4})?|\d{4})$/

/**
 * What each label along the bottom draws, as one or more versions with the
 * classes that hide each where it shouldn't show. Dates, times and numbers
 * show every few labels where all wouldn't fit (labelSteps). Names (Zion,
 * Marketing) all show, cut with … to fit, and step aside only where even three
 * letters won't. `only` picks the buckets this drawing shows in
 */
export function axisTexts(labels: readonly string[], buckets: readonly ChartBucket[], band: (box: number) => number, only: (k: number) => boolean = () => true): { text: string; cls: string }[][] {
  const n = labels.length
  const names = labels.filter((l) => !SKIPPABLE.test(l.trim())).length * 2 > n
  // For names, each bucket's cut labels: null where they don't fit even cut
  const cuts = buckets.map((b, k) => {
    if (!names || !only(k)) return null
    // Cut names sit closer than dates: half the gap, so a phone fits a few more letters
    const room = band(b.box) - (GAP / 2) * b.size
    const out = labels.map((l) => cutToFit(l, room, b.size))
    return out.every((x): x is string => x !== null) ? out : null
  })
  const steps = labelSteps(labels, buckets, band)
  return labels.map((l, i) => {
    // Each version of this label and the buckets it shows in
    const shows = new Map<string, Set<number>>()
    buckets.forEach((_, k) => {
      if (!only(k)) return
      const text = cuts[k]?.[i] ?? ((n - 1 - i) % steps[k]! ? null : l)
      if (text !== null) shows.set(text, (shows.get(text) ?? new Set()).add(k))
    })
    if (!shows.size) return [{ text: l, cls: buckets.map((_, k) => (only(k) ? ` hb-xh${k}` : '')).join('') }]
    return [...shows].map(([text, ks]) => ({ text, cls: buckets.map((_, k) => (only(k) && !ks.has(k) ? ` hb-xh${k}` : '')).join('') }))
  })
}
