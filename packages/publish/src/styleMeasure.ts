import type { SiteStyle } from './siteStyle.ts'

/*
 * From numbers measured on a live web page to a starting `style` for site.json.
 * The browser part is in site-cli.ts (`hatch-site measure <url>`); this part is
 * plain so it can be tested. It only suggests: every value is clamped to the
 * setting's range, and whatever has no setting is named in `notes`.
 */

/** What the measuring script reads from a page, in CSS pixels and computed colors */
export interface Measured {
  viewport: number
  bg: string
  text: string
  link: string | null
  linkUnderline: boolean
  bodyFamily: string
  bodySize: number
  /** Line height in px */
  bodyLine: number
  /** The text column: where the paragraphs start and how wide they run */
  colLeft: number
  colWidth: number
  /** No paragraph wrapped onto a second line, so the width is only how long the text ran */
  colGuess?: boolean
  h1: { size: number; weight: number } | null
  h2: { size: number; weight: number } | null
  headerSticky: boolean
  /** The same page in dark mode, when its colors change there */
  dark?: { bg: string; text: string; link: string | null }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const round = (n: number, step: number) => Math.round(n / step) * step
const r2 = (n: number) => Math.round(n * 100) / 100

/** rgb(a, b, c) or rgba(…) as #rrggbb; null when it's transparent or not a color */
export function toHex(color: string | null): string | null {
  const m = color && /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(color.trim())
  if (!m || (m[4] !== undefined && Number(m[4]) === 0)) return null
  return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`
}

const SERIFS = /georgia|times|charter|cambria|garamond|baskerville|newsreader|merriweather|lora|source serif|pt serif|noto serif|literata|\bserif\b/
const BOOKS = /iowan|palatino|book antiqua|palladio/

/** Which of Hatch's fonts is closest to a CSS font-family list */
export function fontFor(family: string): { font: string; exact: boolean } {
  const first = family
    .split(',')[0]!
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase()
  const all = family.toLowerCase()
  if (/mono|courier|consolas|menlo/.test(first)) return { font: 'mono', exact: /ui-monospace|sf mono|menlo/.test(first) }
  if (BOOKS.test(first)) return { font: 'book', exact: true }
  if (SERIFS.test(first) || (!/sans/.test(all) && /serif/.test(all))) return { font: 'serif', exact: /charter|cambria|georgia/.test(first) }
  if (/^(system-ui|-apple-system|blinkmacsystemfont)$/.test(first)) return { font: 'system', exact: true }
  return { font: 'sans', exact: first.startsWith('inter') }
}

/** A starting style from a page's numbers, and what it couldn't carry over */
export function styleFromMeasure(m: Measured): { style: Partial<SiteStyle>; notes: string[] } {
  const notes: string[] = []
  const size = clamp(Math.round(m.bodySize), 13, 22)
  const f = fontFor(m.bodyFamily)
  const firstFamily = m.bodyFamily
    .split(',')[0]!
    .trim()
    .replace(/^["']|["']$/g, '')
  if (!f.exact) notes.push(`The page's text font is ${firstFamily}. The closest of Hatch's fonts is ${f.font}; to use the real one, add its font file to the vault and name it in style.fonts.`)
  const width = clamp(round(m.colWidth, 4), 360, 960)
  if (m.colGuess) notes.push(`No paragraph on the page runs onto a second line, so the column width (${width}px) is a guess. Measure a post instead.`)
  else if (Math.abs(width - m.colWidth) > 4) notes.push(`The column is ${Math.round(m.colWidth)}px wide; the closest Hatch takes is ${width}px.`)
  const center = m.colLeft + m.colWidth / 2
  const style: Partial<SiteStyle> = {
    font: { body: f.font, headings: f.font },
    size,
    leading: r2(clamp(m.bodyLine / m.bodySize, 1.2, 2)),
    width,
    align: Math.abs(center - m.viewport / 2) < Math.max(40, m.viewport * 0.05) ? 'center' : 'left',
    links: m.linkUnderline ? 'underline' : 'plain',
    header: m.headerSticky ? 'bar' : 'plain',
  }
  if (m.h2) {
    style.scale = r2(clamp(m.h2.size / m.bodySize, 1, 1.6))
    style.headingWeight = clamp(round(m.h2.weight, 50), 300, 800)
  } else if (m.h1) style.headingWeight = clamp(round(m.h1.weight, 50), 300, 800)
  if (m.h1) style.type = { title: { size: clamp(Math.round(m.h1.size), 12, 72), weight: clamp(round(m.h1.weight, 50), 300, 800) } }
  const palette = (bg: string, text: string, link: string | null) => {
    const b = toHex(bg)
    const t = toHex(text)
    return b && t ? { bg: b, text: t, accent: toHex(link) ?? t } : undefined
  }
  const light = palette(m.bg, m.text, m.link)
  const dark = m.dark ? palette(m.dark.bg, m.dark.text, m.dark.link) : undefined
  // A page that is dark to begin with is its dark palette
  const lum = (hex: string) => [1, 3, 5].reduce((sum, i, k) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.2126, 0.7152, 0.0722][k]!, 0)
  if (light && lum(light.bg) < 128 && !dark) style.colors = { dark: light }
  else if (light) style.colors = { light, ...(dark && dark.bg !== light.bg ? { dark } : {}) }
  if (!dark || dark.bg === light?.bg) notes.push('The page looks the same in dark mode, so only its own colors are set; Hatch uses the theme for the other mode.')
  return { style, notes }
}
