import { esc } from '@hatch/text'
import type { Theme } from '@hatch/theme'
import { FONT_STACKS, type SiteStyle } from './siteStyle.ts'
import type { Page } from './templates.ts'

/*
 * Link previews for posts that have no cover picture: a 1200 by 630 card with the
 * site's name, the post's title and its date, in the site's own colors and heading
 * font. The card is drawn as SVG here and turned into a PNG by whoever builds the
 * site (the app uses the browser's canvas), since link previews don't take SVG.
 */

/** Turns a card's SVG into PNG bytes, or null when it can't */
export type CardRaster = (svg: string, width: number, height: number) => Promise<Uint8Array | null>

/** A short hash of text (FNV-1a), for file names */
const fnv = (t: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

const W = 1200
const H = 630

/** How wide a character runs, in average letters: wide scripts and capitals take more room, i and l less */
const unit = (c: string) =>
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 1.8 : /[MW@]/.test(c) ? 1.5 : /[A-Z]|[mw]/.test(c) ? 1.2 : /[il.,'!|:;]/.test(c) ? 0.5 : 1
/** What a reader sees as one character each: an emoji with its parts, a letter with its accent */
const graphemes = (t: string) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t), (s) => s.segment)
/** An emoji runs about as wide as a wide script's character */
export const textWidth = (t: string) => graphemes(t).reduce((n, c) => n + (c.length > 1 && /\p{Extended_Pictographic}/u.test(c) ? 1.8 : unit(c)), 0)

/**
 * Splits a title into lines of about `max` average letters, at most `lines` of them, with … when
 * cut. A word too long for a line (or a script without spaces) breaks across lines
 */
export function wrapTitle(title: string, max: number, lines: number): string[] {
  const out: string[] = []
  let line = ''
  const push = () => {
    if (line) out.push(line)
    line = ''
  }
  for (const word of title.trim().split(/\s+/)) {
    if (line && textWidth(`${line} ${word}`) <= max) {
      line = `${line} ${word}`
      continue
    }
    push()
    // Too long for any line: a character at a time
    for (const c of graphemes(word)) {
      if (textWidth(line + c) > max) push()
      line += c
    }
  }
  push()
  if (out.length <= lines) return out
  const kept = out.slice(0, lines)
  let last = kept[lines - 1]!
  while (last && textWidth(`${last}…`) > max) last = graphemes(last).slice(0, -1).join('')
  kept[lines - 1] = `${last.replace(/[\s.,;:!?-]+$/, '')}…`
  return kept
}

/** The card for one post, as SVG */
export function cardSvg(o: { title: string; site: string; date: string | null; theme: Theme; font: string }): string {
  const t = o.theme.tokens
  const big = wrapTitle(o.title, 28, 2)
  const small = big.length > 1 && wrapTitle(o.title, 28, 3).length > 2
  const lines = small ? wrapTitle(o.title, 36, 4) : big
  const size = small ? 52 : 68
  const top = 300 - ((lines.length - 1) * size * 1.15) / 2
  const date = o.date ? new Date(`${o.date}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${esc(t.bg)}"/><rect x="80" y="80" width="56" height="6" rx="3" fill="${esc(t.accent)}"/><text x="80" y="142" font-family="${esc(o.font)}" font-size="30" font-weight="500" fill="${esc(t.textMuted)}">${esc(o.site.slice(0, 60))}</text><text font-family="${esc(o.font)}" font-size="${size}" font-weight="700" fill="${esc(t.text)}" letter-spacing="-1">${lines.map((l, i) => `<tspan x="80" y="${Math.round(top + i * size * 1.15 + size * 0.35)}"${textWidth(l) * size * 0.56 > W - 160 ? ` textLength="${W - 160}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(l)}</tspan>`).join('')}</text>${date ? `<text x="80" y="550" font-family="${esc(o.font)}" font-size="28" fill="${esc(t.textMuted)}">${esc(date)}</text>` : ''}</svg>`
}

/**
 * Makes a card for every post without a cover, and for the home page when given,
 * saves it beside the page as card.<hash>.png and points the page at it, so its
 * link preview has a picture
 */
export async function socialCards(
  posts: Page[],
  o: { site: string; theme: Theme; accent?: string; style: SiteStyle | null; raster: CardRaster; put(path: string, data: Uint8Array): void; home?: Page },
): Promise<void> {
  const heading = o.style?.font.headings ?? 'sans'
  const font = FONT_STACKS[heading as keyof typeof FONT_STACKS] ?? FONT_STACKS.sans
  const theme = o.accent ? { ...o.theme, tokens: { ...o.theme.tokens, accent: o.accent } } : o.theme
  // The home page's card is the site itself: its name big, its tagline above
  const home = o.home && !o.home.cover && !posts.includes(o.home) ? [o.home] : []
  for (const p of [...posts, ...home]) {
    if (p.cover) continue
    const svg = p === o.home ? cardSvg({ title: o.site, site: o.style?.tagline ?? '', date: null, theme, font }) : cardSvg({ title: p.title, site: o.site, date: p.date, theme, font })
    const png = await o.raster(svg, W, H).catch(() => null)
    if (!png) continue
    // Named by what it shows, so link previews pick up a changed title instead of a cached card
    const name = `${p.url}card.${fnv(svg)}.png`
    o.put(name, png)
    p.card = name
  }
}
