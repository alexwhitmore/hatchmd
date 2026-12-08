import { isDesignTokens, parseThemeObject, type Theme } from '@hatch/theme'

/**
 * Read a vault's theme file as the app starts. The design tokens reader (and the
 * token catalogue it reads names from) loads only for a file in that format.
 */
export async function readThemeFile(json: string): Promise<Theme> {
  const parsed = JSON.parse(json) as unknown
  if (!isDesignTokens(parsed)) return parseThemeObject(parsed)
  const { parseThemeJson } = await import('./themeTokens.ts')
  return parseThemeJson(json)
}
