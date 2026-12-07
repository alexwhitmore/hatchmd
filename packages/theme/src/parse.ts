import { parseColor } from './color.ts'
import { deriveTheme, hatchLight, isSafeTokenValue, type Theme, type ThemeInput } from './core.ts'
import { fromDesignTokens, isDesignTokens, type DesignTokens } from './designTokens.ts'

function designTokensTheme(file: DesignTokens): Partial<ThemeInput> {
  const { tokens, meta } = fromDesignTokens(file)
  return { ...meta, tokens: tokens as ThemeInput['tokens'] }
}

/** Parse and validate a theme JSON file, or a design tokens file whose root `$extensions["md.hatch"]` names its id and appearance. Throws with a readable message. */
export function parseThemeJson(json: string): Theme {
  const parsed = JSON.parse(json) as unknown
  // A design tokens file (Figma variables, Tokens Studio, toDesignTokens) works as a theme too
  const raw = (isDesignTokens(parsed) ? designTokensTheme(parsed) : parsed) as Partial<ThemeInput>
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
