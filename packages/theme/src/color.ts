// Color math for themes: reading colors, mixing them, and keeping text readable (WCAG contrast)

type RGB = [number, number, number]

/** Read a `#rgb`, `#rrggbb` or `rgb()` color into numbers, or null if it is anything else. */
export function parseColor(c: string): RGB | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (hex) {
    const h = hex[1]!.length === 3 ? hex[1]!.replace(/./g, '$&$&') : hex[1]!
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c)
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null
}

const toHex = (c: RGB) =>
  '#' +
  c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')

/** Mix a into b by t (0 = a, 1 = b). */
export function mix(a: string, b: string, t: number): string {
  const x = parseColor(a)
  const y = parseColor(b)
  if (!x || !y) return a
  return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as RGB)
}

function luminance(c: RGB): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }) as RGB
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two colors, from 1 to 21. Colors it cannot read count as 21. */
export function contrast(a: string, b: string): number {
  const x = parseColor(a)
  const y = parseColor(b)
  if (!x || !y) return 21
  const [l1, l2] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number]
  return (l1 + 0.05) / (l2 + 0.05)
}

/** Move `fg` toward `toward` until it reaches `ratio` against `bg`. */
export function ensureContrast(fg: string, bg: string, ratio: number, toward: string): string {
  let c = fg
  for (let i = 0; i < 20 && contrast(c, bg) < ratio; i++) c = mix(c, toward, 0.15)
  return c
}
