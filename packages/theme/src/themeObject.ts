import { parseColor } from './color.ts'
import { deriveTheme, hatchLight, isSafeTokenValue, type Theme, type ThemeInput } from './core.ts'

/** Validate a theme in Hatch's own format, already parsed. Throws with a readable message */
export function parseThemeObject(parsed: unknown): Theme {
  const raw = (parsed ?? {}) as Partial<ThemeInput>
  if (!raw.id || !/^[a-z0-9][a-z0-9-]*$/.test(raw.id)) throw new Error('Theme id must be lowercase letters, numbers and dashes')
  if (raw.appearance !== 'light' && raw.appearance !== 'dark') throw new Error('Theme appearance must be "light" or "dark"')
  const tk = raw.tokens ?? ({} as ThemeInput['tokens'])
  for (const k of ['bg', 'text', 'accent'] as const) if (!tk[k] || !parseColor(tk[k])) throw new Error(`Theme needs a color for "${k}"`)
  // only known tokens with plain color values; no CSS injection
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(tk)) {
    if (!(k in hatchLight.tokens) || typeof v !== 'string') continue
    if (isSafeTokenValue(k, v)) clean[k] = v.trim()
  }
  return deriveTheme({
    id: raw.id,
    name: raw.name ?? raw.id,
    ...(raw.author ? { author: raw.author } : {}),
    appearance: raw.appearance,
    tokens: clean as ThemeInput['tokens'],
    ...(raw.fonts ? { fonts: raw.fonts } : {}),
  })
}
