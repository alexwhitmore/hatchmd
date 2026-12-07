import { nearestToken, TOKENS, tokenInfo, type TokenInfo, type TokenType } from './catalog.ts'
import { checkTheme, hatchDark, hatchLight, type ThemeTokens } from './core.ts'

/** One value that won't work, in plain words */
export interface TokenProblem {
  /** The token as it was given, like `--h-accent` or `accent` */
  token: string
  problem: string
}

const NUM = String.raw`-?(?:\d+\.?\d*|\.\d+)`
const PLAIN_COLOR = new RegExp(
  String.raw`^(?:#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|transparent|currentcolor|(?:rgb|hsl|oklch|oklab|lab|lch|hwb)a?\([\d.,\s%/a-z-]+\)|color\((?:srgb|display-p3|rec2020)[\d.\s/%]+\))$`,
  'i',
)
const VALUE: Record<TokenType, RegExp> = {
  color: PLAIN_COLOR,
  dimension: new RegExp(`^(?:0|${NUM}(?:px|rem|em|%|vw|ch))$`),
  fontWeight: /^(?:[1-9]\d{0,2}|1000)$/,
  duration: new RegExp(`^${NUM}(?:ms|s)$`),
  cubicBezier: new RegExp(`^cubic-bezier\\(\\s*${NUM}\\s*,\\s*${NUM}\\s*,\\s*${NUM}\\s*,\\s*${NUM}\\s*\\)$`),
  number: new RegExp(`^${NUM}$`),
  fontFamily: /^[\w\s'",.-]+$/,
  shadow: /^(?:none|[\w\s#().,%/-]+)$/,
}
const HOW: Record<TokenType, string> = {
  color: 'a color, like #2563eb, rgb(37 99 235) or oklch(0.6 0.2 260)',
  dimension: 'a length, like 16px or 1rem',
  fontWeight: 'a weight from 1 to 1000, like 600',
  duration: 'a time, like 160ms',
  cubicBezier: 'a curve, like cubic-bezier(0.2, 0, 0, 1)',
  number: 'a number',
  fontFamily: 'a list of typefaces, like Georgia, serif',
  shadow: 'a box-shadow list, like 0 1px 2px rgb(0 0 0 / 0.1), or none',
}
// Things a token may never hold: they load files, break out of the rule or run code
const UNSAFE = /[\\;{}<>`@]|url\(|image|expression|javascript:/i

/**
 * Checks values for Hatch's tokens before they are used, the way a type checker
 * would: each name must be a real token (with the nearest one suggested), each
 * value the right kind (a color for a color, a length for a size), nothing
 * unsafe, and colors that change readable pairs still pass WCAG contrast.
 *
 * Names can be CSS variables (`--h-accent`) or theme keys (`accent`). A value
 * may also point at another token with `var(--h-...)` or work one out with
 * `calc()` or `color-mix()`, as long as every token it names exists.
 *
 * @example
 * ```ts
 * checkTokens({ '--h-acent': '#0a7', '--h-radius': 'round' })
 * // [{ token: '--h-acent', problem: 'isn’t a Hatch token. Did you mean --h-accent?' },
 * //  { token: '--h-radius', problem: '"round" isn’t a length, like 16px or 1rem' }]
 * ```
 */
export function checkTokens(values: Record<string, string>, { appearance = 'light' }: { appearance?: 'light' | 'dark' } = {}): TokenProblem[] {
  const problems: TokenProblem[] = []
  const colors: Partial<ThemeTokens> = {}
  for (const [token, raw] of Object.entries(values)) {
    const info = tokenInfo(token)
    if (!info) {
      const near = token.startsWith('--')
        ? nearestToken(token)
        : nearestToken(
            token,
            TOKENS.filter((x) => x.key).map((x) => x.key!),
          )
      problems.push({ token, problem: `isn’t a Hatch token${near ? `. Did you mean ${near}?` : ''}` })
      continue
    }
    const problem = valueProblem(info, raw)
    if (problem) problems.push({ token, problem })
    else if (info.key && info.type === 'color' && PLAIN_COLOR.test(String(raw).trim())) colors[info.key] = String(raw).trim()
  }
  // Readable pairs, on the built-in theme of that appearance with these colors in place
  if (Object.keys(colors).length) {
    const base = appearance === 'dark' ? hatchDark : hatchLight
    const changed = new Set(Object.keys(colors))
    for (const issue of checkTheme({ ...base, tokens: { ...base.tokens, ...colors } })) {
      const [fg, , bg] = issue.pair.split(' ')
      if (!changed.has(fg!) && !changed.has(bg!)) continue
      problems.push({ token: changed.has(fg!) ? fg! : bg!, problem: `${issue.pair} is ${issue.ratio}:1, it needs ${issue.min}:1 to stay readable` })
    }
  }
  return problems
}

function valueProblem(info: TokenInfo, raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return `needs ${HOW[info.type]}`
  const v = raw.trim()
  if (v.length > 300 || UNSAFE.test(v)) return `"${short(v)}" can’t be used: a token holds only ${HOW[info.type]}`
  // A pointer at other tokens, or a value worked out from them
  if (/^(?:var|calc|color-mix|min|max|clamp)\(/i.test(v)) {
    for (const m of v.matchAll(/var\(\s*(--[\w-]+)/g)) if (!tokenInfo(m[1]!)) return `uses ${m[1]}, which isn’t a Hatch token${nearestToken(m[1]!) ? `. Did you mean ${nearestToken(m[1]!)}?` : ''}`
    return null
  }
  if (!VALUE[info.type].test(v)) return `"${short(v)}" isn’t ${HOW[info.type]}`
  if (info.type === 'cubicBezier') {
    const [x1, , x2] = v.match(new RegExp(NUM, 'g'))!.map(Number)
    if (x1! < 0 || x1! > 1 || x2! < 0 || x2! > 1) return 'a curve’s first and third numbers must be from 0 to 1'
  }
  return null
}

const short = (v: string) => (v.length > 40 ? `${v.slice(0, 40)} (cut)` : v)
