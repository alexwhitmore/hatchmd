import { TOKENS } from './catalog.ts'

/** Where the app writes the theme schema, beside the themes folder so it isn't read as a theme */
export const THEME_SCHEMA_FILE = '.hatch/theme.schema.json'

/**
 * A JSON Schema for theme files in .hatch/themes/. A theme points at it with
 * `"$schema": "../theme.schema.json"`, so editors like VS Code complete each
 * token's name, explain on hover what it does and flag a misspelled one.
 * Coding agents read the same descriptions.
 */
export function themeSchema(): Record<string, unknown> {
  const tokens: Record<string, unknown> = {}
  for (const x of TOKENS) {
    if (!x.key) continue
    const asks = x.asks?.length ? ` Asks: ${x.asks.join('; ')}.` : ''
    tokens[x.key] = {
      type: 'string',
      description: `${x.does}. ${x.type === 'shadow' ? 'A box-shadow list' : 'A color: hex, rgb() or hsl()'}${x.derived ? ', worked out from bg, text and accent unless set' : ''}.${asks}`,
    }
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Hatch theme',
    description: 'A theme for Hatch. Only bg, text and accent are required: every other color is worked out from them and kept readable.',
    type: 'object',
    properties: {
      $schema: { type: 'string' },
      id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', description: 'Unique id: lowercase letters, numbers and dashes' },
      name: { type: 'string', description: 'Name shown in Settings, Appearance' },
      author: { type: 'string', description: 'Who made it' },
      appearance: { enum: ['light', 'dark'], description: 'Light or dark, which decides the colors that get worked out' },
      fonts: { type: 'object', properties: { text: { enum: ['sans', 'serif', 'mono'], description: 'Typeface of note text' } }, additionalProperties: false },
      tokens: { type: 'object', properties: tokens, required: ['bg', 'text', 'accent'], additionalProperties: false, description: 'The colors you set' },
    },
    required: ['id', 'appearance', 'tokens'],
    additionalProperties: false,
  }
}
