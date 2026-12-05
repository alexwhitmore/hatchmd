import { esc } from '@hatch/text'
import type { CardRaster } from './socialCards.ts'

/*
 * A tab icon for sites that don't pick one: the site name's first letter on a
 * rounded square in the site's accent color. `favicon` (a picture in the vault)
 * or the logo wins, and `favicon: false` leaves the tab without one.
 */

/** A short hash of text (FNV-1a), for file names that change with the icon */
const fnv = (t: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Black or white, whichever reads better on the color; white when the color isn't #rgb or #rrggbb */
export function inkOn(color: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (!m) return '#fff'
  const hex = m[1]!.length === 3 ? m[1]!.replace(/./g, '$&$&') : m[1]!
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  // Contrast against white vs against black: the larger wins
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? '#fff' : '#000'
}

/** The first letter (or emoji) of the site's name, capitalized */
export function initial(title: string): string {
  const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(title.trim())[Symbol.iterator]().next().value?.segment ?? ''
  return first.toLocaleUpperCase() || 'H'
}

/** The icon as SVG, drawn on a 64 by 64 square */
export function faviconSvg(title: string, accent: string): string {
  const color = /^#[0-9a-f]{3,8}$/i.test(accent.trim()) ? accent.trim() : '#111'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${esc(color)}"/><text x="32" y="32" dy=".35em" text-anchor="middle" font-family="system-ui,-apple-system,'Segoe UI',Roboto,sans-serif" font-size="38" font-weight="600" fill="${inkOn(color)}">${esc(initial(title))}</text></svg>`
}

/**
 * Makes the tab icon (SVG) and, when the builder can draw pictures, the 180px
 * icon iOS uses for home screens and Safari tabs. Returns the paths for the shell
 */
export async function autoFavicon(title: string, accent: string, raster: CardRaster | undefined, put: (path: string, data: Uint8Array) => void): Promise<{ icon: string; touchIcon?: string }> {
  const svg = faviconSvg(title, accent)
  const icon = `favicon.${fnv(svg)}.svg`
  put(icon, new TextEncoder().encode(svg))
  // iOS wants a square without transparent corners: the same letter on a full square
  const square = svg.replace('rx="14"', '').replace('width="64" height="64" viewBox', 'width="180" height="180" viewBox')
  const png = raster ? await raster(square, 180, 180).catch(() => null) : null
  if (!png) return { icon }
  const touchIcon = `apple-touch-icon.${fnv(square)}.png`
  put(touchIcon, png)
  return { icon, touchIcon }
}
