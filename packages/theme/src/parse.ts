import type { Theme, ThemeInput } from './core.ts'
import { type DesignTokens, fromDesignTokens } from './designTokens.ts'
import { isDesignTokens } from './isDesignTokens.ts'
import { parseThemeObject } from './themeObject.ts'

function designTokensTheme(file: DesignTokens): Partial<ThemeInput> {
  const { tokens, meta } = fromDesignTokens(file)
  return { ...meta, tokens: tokens as ThemeInput['tokens'] }
}

/** Parse and validate a theme JSON file, or a design tokens file whose root `$extensions["md.hatch"]` names its id and appearance. Throws with a readable message. */
export function parseThemeJson(json: string): Theme {
  const parsed = JSON.parse(json) as unknown
  // A design tokens file (Figma variables, Tokens Studio, toDesignTokens) works as a theme too
  return parseThemeObject(isDesignTokens(parsed) ? designTokensTheme(parsed) : parsed)
}
