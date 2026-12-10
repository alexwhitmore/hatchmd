import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkTokens, findTokens, fromDesignTokens, hatchLight, nord, parseThemeJson, themeSchema, themeToCss, toDesignTokens, TOKENS, tokenInfo } from './index.ts'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const declared = (css: string) => new Map([...css.matchAll(/(--h-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))

describe('token catalogue', () => {
  it('describes every color a theme sets and every token the editor reads', () => {
    const named = new Set(TOKENS.map((t) => t.name))
    expect(Object.keys(themeToCss(hatchLight)).filter((n) => n !== '--h-select-chevron' && !named.has(n as never))).toEqual([])
    // What someone styling the editor package can set: everything its stylesheets read, minus the editor's own wiring
    const internal = new Set([
      '--h-callout-icon',
      '--h-peer',
      '--h-peer-fg',
      '--h-select-chevron',
      '--h-visible-h',
      '--h-keyboard',
      '--h-safe-bottom',
      '--h-safe-left',
      '--h-safe-right',
      '--h-segmented-edge',
      '--h-img-ratio',
      '--h-z-popover',
      '--h-z-toast',
      '--h-border-field',

      '--h-on-image',
      '--h-font-emoji',
    ])
    const css = ['../../editor/src/editor.css', '../../app/src/styles/01-buttons.css', '../../app/src/styles/08-menus.css', '../../app/src/styles/28-live.css'].map(read).join('\n')
    expect([...css.matchAll(/var\((--h-[\w-]+)/g)].map((m) => m[1]!).filter((n) => !internal.has(n) && !named.has(n as never))).toEqual([])
  })

  it('keeps defaults the same as the stylesheets', () => {
    const css = new Map([...declared(read('./tokens.css')), ...declared(/\.h-editor \{\s*--h-gap:[^}]*\}/.exec(read('../../editor/src/editor.css'))![0])])
    expect(TOKENS.filter((t) => t.default && css.has(t.name) && t.default !== css.get(t.name)).map((t) => t.name)).toEqual([])
    expect(css.get('--h-gap-block')).toBeDefined()
  })

  it('finds the token a request in words means', () => {
    expect(findTokens('change the brand color')[0]?.name).toBe('--h-accent')
    expect(findTokens('rounder cards')[0]?.name).toBe('--h-radius')
    expect(findTokens('more room between paragraphs')[0]?.name).toBe('--h-gap')
  })
})

describe('checkTokens', () => {
  it('names misspelled tokens, wrong kinds of value and unsafe ones', () => {
    expect(checkTokens({ '--h-acent': '#0a7', '--h-radius': 'round', '--h-dur-1': '100', accent: 'url(x)' })).toEqual([
      { token: '--h-acent', problem: 'isn’t a Hatch token. Did you mean --h-accent?' },
      { token: '--h-radius', problem: '"round" isn’t a length, like 16px or 1rem' },
      { token: '--h-dur-1', problem: '"100" isn’t a time, like 160ms' },
      { token: 'accent', problem: '"url(x)" can’t be used: a token holds only a color, like #2563eb, rgb(37 99 235) or oklch(0.6 0.2 260)' },
    ])
  })

  it('takes pointers at real tokens and modern colors', () => {
    expect(checkTokens({ '--h-gap': 'calc(var(--h-editor-size) * 1)', '--h-accent': 'oklch(0.6 0.2 260)', '--h-ease': 'cubic-bezier(0.2, 0, 0, 1)' })).toEqual([])
    expect(checkTokens({ '--h-gap': 'var(--h-size)' })[0]?.problem).toMatch(/isn’t a Hatch token/)
  })

  it('flags colors that make text unreadable', () => {
    expect(checkTokens({ text: '#dddddd' })).toEqual([expect.objectContaining({ token: 'text', problem: expect.stringMatching(/^text on bg is [\d.]+:1, it needs 4.5:1/) })])
  })
})

describe('design tokens', () => {
  it('round-trips a theme through the W3C format', () => {
    const file = toDesignTokens(nord)
    const color = file.color as Record<string, { $value: { colorSpace: string; hex: string }; $description: string }>
    expect(color.accent!.$value).toMatchObject({ colorSpace: 'srgb', hex: '#88c0d0' })
    expect(color.accent!.$description).toMatch(/brand color/)
    expect((file.radius as Record<string, unknown>)['radius-sm']).toMatchObject({ $value: { value: 6, unit: 'px' } })
    expect((file.font as Record<string, unknown>)['font-text']).toMatchObject({ $value: '{font.font-ui}' })
    const back = parseThemeJson(JSON.stringify(file))
    expect(back.id).toBe('nord')
    expect(back.tokens.accent).toBe(nord.tokens.accent)
    expect(back.tokens.bg).toBe(nord.tokens.bg)
  })

  it('reads files from other tools, following aliases', () => {
    const got = fromDesignTokens({
      brand: { $type: 'color', primary: { $value: { colorSpace: 'srgb', components: [0, 0.5, 0.4], hex: '#008066' } } },
      color: { $type: 'color', accent: { $value: '{brand.primary}' }, 'bg-subtle': { $value: { colorSpace: 'oklch', components: [0.97, 0.01, 90] } } },
      radius: { $type: 'dimension', radius: { $value: { value: 12, unit: 'px' } } },
      shadow: {
        shadow: {
          $type: 'shadow',
          $value: {
            color: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.1 },
            offsetX: { value: 0, unit: 'px' },
            offsetY: { value: 1, unit: 'px' },
            blur: { value: 2, unit: 'px' },
            spread: { value: 0, unit: 'px' },
          },
        },
      },
    })
    expect(got.tokens).toEqual({ accent: '#008066', bgSubtle: 'oklch(0.97 0.01 90)', shadow: '0 1px 2px 0 rgb(0 0 0 / 0.1)' })
    expect(got.vars).toEqual({ '--h-radius': '12px' })
    expect(got.unused).toEqual(['brand.primary'])
  })

  it('gives theme files a schema that describes each token', () => {
    const tokens = (themeSchema().properties as Record<string, { properties: Record<string, { description: string }> }>).tokens!.properties
    expect(tokens.accent!.description).toMatch(/brand color/)
    expect(Object.keys(tokens)).toHaveLength(TOKENS.filter((t) => t.key).length)
    expect(tokenInfo('accent')?.name).toBe('--h-accent')
  })
})
