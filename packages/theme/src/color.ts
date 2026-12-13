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

// -- Perceptual color (OKLab, OKLCH) -------------------------------------------------
// Readable colors are found in OKLCH, where lightness is what the eye sees and
// hue and colorfulness are separate dials. Making a link readable then means
// moving its lightness alone, so it keeps the accent's hue. Mixing it toward the
// text color in sRGB (the old way) dulled it and pulled the hue toward grey.

type Lab = [number, number, number]

const lin = (v: number) => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const gam = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

function toLab(c: RGB): Lab {
  const [r, g, b] = c.map(lin) as RGB
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}

/** OKLab to linear sRGB, unclamped, so callers can tell when a color falls outside the screen's range. */
function labToLinear([L, a, b]: Lab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

const inGamut = (c: RGB) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4)

/**
 * The OKLab color as sRGB. One outside the screen's range keeps its lightness
 * and hue and loses just enough colorfulness to fit, instead of clipping to a
 * different hue.
 */
function fromLab(lab: Lab): RGB {
  const L = Math.max(0, Math.min(1, lab[0]))
  let k = 1
  if (!inGamut(labToLinear([L, lab[1], lab[2]]))) {
    let lo = 0
    let hi = 1
    for (let i = 0; i < 16; i++) {
      k = (lo + hi) / 2
      if (inGamut(labToLinear([L, lab[1] * k, lab[2] * k]))) lo = k
      else hi = k
    }
    k = lo
  }
  return labToLinear([L, lab[1] * k, lab[2] * k]).map((v) => gam(Math.max(0, Math.min(1, v)))) as RGB
}

/** A color's OKLCH parts: lightness 0 to 1, chroma (colorfulness, 0 for grey) and hue in degrees. Null if it can't be read. */
export function toOklch(c: string): { l: number; c: number; h: number } | null {
  const rgb = parseColor(c)
  if (!rgb) return null
  const [L, a, b] = toLab(rgb)
  return { l: L, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 }
}

/** The hex color for OKLCH parts. Out of range colors keep lightness and hue. */
export function fromOklch(l: number, c: number, h: number): string {
  const r = (h * Math.PI) / 180
  return toHex(fromLab([l, c * Math.cos(r), c * Math.sin(r)]))
}

/** Mix a into b by t (0 = a, 1 = b). A t below 0 or above 1 goes past the ends. */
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

/**
 * Make `fg` reach `ratio` against `bg` by changing its lightness only, in the
 * direction of `toward` (lighter if `toward` is lighter than `bg`, otherwise
 * darker). Hue and colorfulness stay, so a theme's orange link stays orange
 * instead of turning brown or grey. It moves no further than it has to. If
 * even black or white can't reach the ratio, it gets as close as it can.
 */
export function ensureContrast(fg: string, bg: string, ratio: number, toward: string): string {
  if (contrast(fg, bg) >= ratio) return fg
  const f = parseColor(fg)
  const w = parseColor(toward)
  if (!f || !w) return fg
  const lab = toLab(f)
  const b = parseColor(bg)
  const target = toLab(w)[0]
  const bgL = b ? toLab(b)[0] : lab[0]
  // Toward the side `toward` is on, judged against the background (a color already past `toward` still moves away from the background), or simply away from the background when the two are equally light
  const up = target !== bgL ? target > bgL : bgL < 0.5
  const at = (L: number) => toHex(fromLab([L, lab[1], lab[2]]))
  const end = up ? 1 : 0
  if (contrast(at(end), bg) < ratio) return at(end)
  // Search the lightness between where it is and the end for the smallest move that reads
  let near = lab[0]
  let far = end
  for (let i = 0; i < 24; i++) {
    const mid = (near + far) / 2
    if (contrast(at(mid), bg) >= ratio) far = mid
    else near = mid
  }
  return at(far)
}
