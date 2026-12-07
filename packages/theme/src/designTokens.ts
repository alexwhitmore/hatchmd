import { TOKENS, tokenInfo, type TokenInfo } from './catalog.ts'
import { checkTokens, type TokenProblem } from './checkTokens.ts'
import { FOUNDATION } from './foundation.ts'
import { hatchLight, type Theme, type ThemeTokens } from './core.ts'

/*
 * Themes in the W3C Design Tokens format (Design Tokens Format Module 2025.10),
 * the JSON that Figma variables exports, Tokens Studio, Style Dictionary and
 * Penpot read and write. Every token keeps its description, so a tool or an
 * agent that reads the file knows what each one does.
 *
 * Paths are `color.<theme key>` and `shadow.<theme key>` for what a theme sets,
 * and `<group>.<name without --h->` for the rest, like `radius.radius-sm` for
 * `--h-radius-sm`. The theme's id, name and appearance ride in the root's
 * `$extensions["md.hatch"]`, so the file can go straight into .hatch/themes/.
 */

/** The extension key Hatch's own data rides under */
export const DESIGN_TOKENS_EXTENSION = 'md.hatch'

/** A design tokens file: groups of tokens, each with `$value`, `$type` and `$description` */
export type DesignTokens = { [k: string]: unknown }

type Dim = { value: number; unit: string }
type DtColor = { colorSpace: string; components: (number | 'none')[]; alpha?: number; hex?: string }

/**
 * A theme as a design tokens file. Colors and shadows come from the theme, the
 * sizes, fonts, weights and motion from Hatch's defaults. Values worked out from
 * other tokens at runtime (`color-mix()`, `calc()`) become aliases where they
 * point at one token, and are left out otherwise.
 *
 * @example
 * ```ts
 * const json = JSON.stringify(toDesignTokens(nord), null, 2) // nord.tokens.json
 * ```
 */
export function toDesignTokens(theme: Theme = hatchLight): DesignTokens {
  const out: DesignTokens = {
    $description: `${theme.name}, a Hatch theme. Each token is a --h-* CSS variable`,
    $extensions: { [DESIGN_TOKENS_EXTENSION]: { id: theme.id, name: theme.name, appearance: theme.appearance, ...(theme.author ? { author: theme.author } : {}) } },
  }
  const values: Record<string, string> = {
    ...FOUNDATION,
    ...cssDefaults(),
    ...(theme.fonts?.text === 'serif' ? { '--h-font-text': 'var(--h-font-serif)' } : theme.fonts?.text === 'mono' ? { '--h-font-text': 'var(--h-font-mono)' } : {}),
  }
  for (const info of TOKENS) {
    const css = info.key ? theme.tokens[info.key] : values[info.name]
    if (css === undefined) continue
    const value = toValue(info, css)
    if (value === undefined) continue
    const [group, name] = pathOf(info)
    const g = (out[group] ??= { $type: info.type }) as DesignTokens
    g[name] = { ...(g.$type === info.type ? {} : { $type: info.type }), $value: value, $description: info.does }
  }
  return out
}

/** What `fromDesignTokens` found */
export interface ImportedTokens {
  /** Colors and shadows by theme key, ready for a theme file's `tokens` */
  tokens: Partial<ThemeTokens>
  /** Every other Hatch token found, as CSS variables, like `{ "--h-radius": "12px" }` */
  vars: Record<string, string>
  /** Hatch's own data from the root's `$extensions`: id, name, appearance */
  meta: { id?: string; name?: string; appearance?: 'light' | 'dark'; author?: string }
  /** Token paths that don't name a Hatch token, like `color.brand.primary`. Map them by hand */
  unused: string[]
  /** Values that were found but won't work */
  problems: TokenProblem[]
}

/**
 * Reads a design tokens file (Figma variables, Tokens Studio, Style Dictionary, or
 * one `toDesignTokens` wrote). A token is Hatch's when its last name is a theme key
 * (`accent`, `bg-subtle`) or a CSS name without `--h-` (`radius-sm`). Aliases like
 * `{color.accent}` are followed, and every value is checked with `checkTokens`.
 */
export function fromDesignTokens(file: DesignTokens): ImportedTokens {
  const found: { path: string; type?: string; value: unknown }[] = []
  walk(file, [], undefined, found)
  const byPath = new Map(found.map((f) => [f.path, f]))
  const resolve = (value: unknown, depth = 0): unknown => {
    if (typeof value !== 'string' || !/^\{[^{}]+\}$/.test(value)) return value
    const target = byPath.get(value.slice(1, -1))
    return target && depth < 10 ? resolve(target.value, depth + 1) : undefined
  }
  const tokens: Record<string, string> = {}
  const vars: Record<string, string> = {}
  const unused: string[] = []
  for (const f of found) {
    const info = match(f.path)
    const css = info ? toCss(info, resolve(f.value), f.type) : undefined
    if (!info || css === undefined) {
      unused.push(f.path)
      continue
    }
    if (info.key) tokens[info.key] = css
    else vars[info.name] = css
  }
  const ext = (file.$extensions as Record<string, unknown> | undefined)?.[DESIGN_TOKENS_EXTENSION] as ImportedTokens['meta'] | undefined
  const meta: ImportedTokens['meta'] = {}
  if (typeof ext?.id === 'string') meta.id = ext.id
  if (typeof ext?.name === 'string') meta.name = ext.name
  if (ext?.appearance === 'light' || ext?.appearance === 'dark') meta.appearance = ext.appearance
  if (typeof ext?.author === 'string') meta.author = ext.author
  const problems = checkTokens({ ...tokens, ...vars }, meta.appearance ? { appearance: meta.appearance } : {})
  const bad = new Set(problems.filter((p) => !/ is [\d.]+:1/.test(p.problem)).map((p) => p.token))
  for (const k of bad) {
    delete tokens[k]
    delete vars[k]
  }
  return { tokens, vars, meta, unused, problems }
}

/** Does this JSON look like a design tokens file rather than a Hatch theme file? */
export function isDesignTokens(raw: unknown): raw is DesignTokens {
  if (!raw || typeof raw !== 'object' || 'tokens' in raw) return false
  const r = raw as Record<string, unknown>
  return Object.values(r).some((v) => v && typeof v === 'object' && ('$value' in v || Object.values(v).some((w) => w && typeof w === 'object' && '$value' in w)))
}

function walk(node: unknown, path: string[], type: string | undefined, out: { path: string; type?: string; value: unknown }[]) {
  if (!node || typeof node !== 'object' || out.length > 5000 || path.length > 12) return
  const n = node as Record<string, unknown>
  const t = typeof n.$type === 'string' ? n.$type : type
  if ('$value' in n) {
    out.push({ path: path.join('.'), ...(t ? { type: t } : {}), value: n.$value })
    return
  }
  for (const [k, v] of Object.entries(n)) if (!k.startsWith('$')) walk(v, [...path, k], t, out)
}

function pathOf(info: TokenInfo): [string, string] {
  return [info.group, info.key ?? info.name.slice(4)]
}

function match(path: string): TokenInfo | undefined {
  const last = path.split('.').at(-1)!
  const camel = last.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
  const byKey = tokenInfo(camel)
  if (byKey?.key) return byKey
  return tokenInfo(`--h-${last}`) ?? tokenInfo(`--h-${path.split('.').join('-')}`)
}

// The defaults in the catalogue that FOUNDATION doesn't carry (fonts, motion, note sizes)
function cssDefaults(): Record<string, string> {
  return Object.fromEntries(TOKENS.filter((x) => x.default).map((x) => [x.name, x.default!]))
}

// -- CSS to design tokens ---------------------------------------------------------

function toValue(info: TokenInfo, css: string): unknown {
  const v = css.trim()
  const alias = /^var\(\s*(--h-[\w-]+)\s*(?:,[^)]*)?\)$/.exec(v)
  if (alias) {
    const target = tokenInfo(alias[1]!)
    return target ? `{${pathOf(target).join('.')}}` : undefined
  }
  switch (info.type) {
    case 'color':
      return colorOf(v) ?? undefined
    case 'dimension':
    case 'duration':
      return dimOf(v) ?? undefined
    case 'fontWeight':
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : undefined
    case 'cubicBezier': {
      const m = /^cubic-bezier\(([^)]+)\)$/.exec(v)
      return m ? m[1]!.split(',').map(Number) : undefined
    }
    case 'fontFamily':
      return v.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, ''))
    case 'shadow':
      return shadowOf(v)
  }
}

function dimOf(v: string): Dim | null {
  const m = /^(-?\d*\.?\d+)(px|rem|ms|s)$/.exec(v)
  return m ? { value: Number(m[1]), unit: m[2]! } : v === '0' ? { value: 0, unit: 'px' } : null
}

function colorOf(v: string): DtColor | null {
  let rgb: number[] | null = null
  let alpha = 1
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v)
  if (hex) {
    const h = hex[1]!.length <= 4 ? hex[1]!.replace(/./g, '$&$&') : hex[1]!
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    if (h.length === 8) alpha = parseInt(h.slice(6, 8), 16) / 255
  } else {
    const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(v)
    if (!m) return null
    rgb = [m[1], m[2], m[3]].map(Number)
    if (m[4]) alpha = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4])
  }
  const hexOut = '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
  return { colorSpace: 'srgb', components: rgb.map((c) => round(c / 255)), ...(alpha < 1 ? { alpha: round(alpha) } : {}), hex: hexOut }
}

function shadowOf(v: string): unknown {
  if (v === 'none') return undefined
  const layers = v.split(/,(?![^(]*\))/).map((part) => {
    let p = part.trim()
    const color = /(#[0-9a-f]{3,8}|rgba?\([^)]*\))/i.exec(p)
    if (!color) return null
    p = p.replace(color[0], '').trim()
    const inset = /\binset\b/.test(p)
    const dims = p.replace('inset', '').trim().split(/\s+/).map(dimOf)
    if (dims.length < 2 || dims.length > 4 || dims.some((d) => !d)) return null
    const px = (i: number) => dims[i] ?? { value: 0, unit: 'px' }
    const c = colorOf(color[0])
    return c ? { color: c, offsetX: px(0), offsetY: px(1), blur: px(2), spread: px(3), ...(inset ? { inset: true } : {}) } : null
  })
  if (layers.some((l) => !l)) return undefined
  return layers.length === 1 ? layers[0] : layers
}

const round = (n: number) => Math.round(n * 10000) / 10000

// -- Design tokens to CSS ---------------------------------------------------------

function toCss(info: TokenInfo, value: unknown, type: string | undefined): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (type === 'color' || info.type === 'color') return cssColor(value as DtColor)
  if (Array.isArray(value) && info.type === 'cubicBezier') return `cubic-bezier(${value.join(', ')})`
  if (Array.isArray(value) && info.type === 'fontFamily') return value.map((f) => (/\s/.test(String(f)) ? `'${String(f)}'` : String(f))).join(', ')
  if (info.type === 'shadow') {
    const layers = (Array.isArray(value) ? value : [value]) as { color: DtColor | string; offsetX: Dim; offsetY: Dim; blur: Dim; spread: Dim; inset?: boolean }[]
    const parts = layers.map((l) => {
      const c = typeof l.color === 'string' ? l.color : cssColor(l.color)
      return c ? `${l.inset ? 'inset ' : ''}${[l.offsetX, l.offsetY, l.blur, l.spread].map(cssDim).join(' ')} ${c}` : undefined
    })
    return parts.every(Boolean) ? parts.join(', ') : undefined
  }
  if (typeof value === 'object' && 'value' in value && 'unit' in value) return cssDim(value as Dim)
  return undefined
}

const cssDim = (d: Dim | undefined) => (d && typeof d.value === 'number' ? `${d.value}${d.value === 0 ? '' : d.unit}` : '0')

function cssColor(c: DtColor): string | undefined {
  if (!c || typeof c !== 'object' || !Array.isArray(c.components)) return undefined
  const a = c.alpha ?? 1
  // The hex is the file's own fallback for any color space: plain hex works everywhere a theme color goes
  if (a === 1 && c.hex && /^#[0-9a-f]{6}$/i.test(c.hex)) return c.hex.toLowerCase()
  const parts = c.components.map((x) => (x === 'none' ? 'none' : String(round(Number(x)))))
  const tail = a < 1 ? ` / ${round(a)}` : ''
  switch (c.colorSpace) {
    case 'srgb':
      return `rgb(${c.components.map((x) => (x === 'none' ? 0 : Math.round(Number(x) * 255))).join(' ')}${tail})`
    case 'hsl':
    case 'hwb':
      return `${c.colorSpace}(${parts[0]} ${parts[1]}% ${parts[2]}%${tail})`
    case 'oklch':
    case 'oklab':
    case 'lab':
    case 'lch':
      return `${c.colorSpace}(${parts.join(' ')}${tail})`
    case 'display-p3':
    case 'rec2020':
      return `color(${c.colorSpace} ${parts.join(' ')}${tail})`
    default:
      return c.hex ?? undefined
  }
}
