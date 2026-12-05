import { describe, expect, it } from 'vitest'
import { builtinThemes, checkTheme, contrast, deriveTheme, isSafeTokenValue, parseThemeJson } from './index.ts'

describe('themes', () => {
  it.each(builtinThemes.map((t) => [t.name, t]))('%s passes the contrast lint', (_n, theme) => {
    expect(checkTheme(theme)).toEqual([])
  })

  it('derives a full theme from three colors and keeps text readable', () => {
    const t = parseThemeJson('{"id":"x","name":"X","appearance":"light","tokens":{"bg":"#fffdf5","text":"#222222","accent":"#ffcc00"}}')
    expect(contrast(t.tokens.textFaint, t.tokens.bg)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.tokens.link, t.tokens.bg)).toBeGreaterThanOrEqual(4.5)
  })

  it('rejects unsafe values', () => {
    const t = parseThemeJson('{"id":"x","appearance":"dark","tokens":{"bg":"#000000","text":"#ffffff","accent":"#ff0000","link":"red;background:url(x)"}}')
    expect(t.tokens.link).not.toContain('url')
    expect(() => parseThemeJson('{"id":"Bad Id","appearance":"dark","tokens":{}}')).toThrow()
  })
})

describe('theme value filter', () => {
  it.each([
    ['link', '#ff0000', true],
    ['link', 'rgba(1, 2, 3, 0.5)', true],
    ['link', 'hsl(200deg 50% 40%)', true],
    ['shadow', '0 1px 2px rgba(0,0,0,0.5), 0 8px 16px #000', true],
    ['link', 'image-set("x.png" 1x)', false],
    ['link', '\\75 rl(x)', false],
    ['link', 'red;background:red', false],
    ['link', 'var(--x)', false],
    ['bg', 'color-mix(in srgb, red, blue)', false],
  ])('%s = %s → %s', (k, v, ok) => {
    expect(isSafeTokenValue(k, v)).toBe(ok)
  })
})

describe('dim text', () => {
  it('lifts body text that fails AA and keeps every pair readable', () => {
    const t = deriveTheme({ id: 'moss', name: 'Moss', appearance: 'dark', tokens: { bg: '#1a1f1a', text: '#5a625a', accent: '#9ccc65' } })
    expect(checkTheme(t)).toEqual([])
    expect(t.tokens.text).not.toBe('#5a625a')
  })
})

describe('foundation tokens', () => {
  it('match base.css, so sites and the app share one set of sizes', async () => {
    const { readFileSync } = await import('node:fs')
    const css = ['./base.css', './tokens.css']
      .map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'))
      .join('\n')
      .replace(/\s+/g, ' ')
    const { FOUNDATION, FOUNDATION_DARK } = await import('./foundation.ts')
    for (const [k, v] of Object.entries({ ...FOUNDATION, ...FOUNDATION_DARK })) expect(css, k).toContain(`${k}: ${v};`)
  })
})

describe('code colors', () => {
  it('replace colors the contrast check cannot read', () => {
    const t = parseThemeJson(
      JSON.stringify({
        id: 'x',
        appearance: 'light',
        tokens: { bg: '#ffffff', text: '#111111', accent: '#2f6fdb', syntaxComment: '#1114', syntaxString: 'hsl(120, 50%, 50%)', syntaxKeyword: 'transparent' },
      }),
    )
    expect(checkTheme(t)).toEqual([])
    expect(t.tokens.syntaxComment).toMatch(/^#[0-9a-f]{6}$/)
  })
  it('keep a readable custom color and lift an unreadable one', () => {
    const t = deriveTheme({ id: 'x', name: 'x', appearance: 'dark', tokens: { bg: '#101010', text: '#eeeeee', accent: '#88c0d0', syntaxKeyword: '#ff79c6', syntaxString: '#202020' } })
    expect(t.tokens.syntaxKeyword).toBe('#ff79c6')
    expect(contrast(t.tokens.syntaxString, t.tokens.codeBg)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('more contrast', () => {
  it('gives every theme stronger border colors of its own', async () => {
    const { highContrastBorders, mix, parseColor, themeToCss } = await import('./index.ts')
    for (const theme of builtinThemes) {
      const t = theme.tokens
      expect(parseColor(t.borderHc), theme.id).not.toBeNull()
      expect(parseColor(t.borderStrongHc), theme.id).not.toBeNull()
      // One step up each: clearer than the usual lines, quieter than a field's edge
      expect(t.borderHc, theme.id).toBe(mix(t.borderStrong, t.borderControl, 0.3))
      expect(t.borderStrongHc, theme.id).toBe(mix(t.borderStrong, t.borderControl, 0.5))
      expect({ borderHc: t.borderHc, borderStrongHc: t.borderStrongHc }).toEqual(highContrastBorders(t))
      expect(contrast(t.borderHc, t.bg), theme.id).toBeGreaterThan(contrast(t.border, t.bg))
      expect(contrast(t.borderStrongHc, t.bg), theme.id).toBeGreaterThan(contrast(t.borderStrong, t.bg))
      expect(contrast(t.borderStrongHc, t.bg), theme.id).toBeLessThan(contrast(t.borderControl, t.bg))
      const css = themeToCss(theme)
      expect(css['--h-border-hc']).toBe(t.borderHc)
      expect(css['--h-border-strong-hc']).toBe(t.borderStrongHc)
    }
  })

  it('works them out for a theme a person wrote, and keeps the ones they set', () => {
    const base = { id: 'x', appearance: 'dark', tokens: { bg: '#101418', text: '#e8eef2', accent: '#4fb3ff', borderStrong: '#203040' } }
    const t = parseThemeJson(JSON.stringify(base)).tokens
    expect(t.borderHc).not.toBe(builtinThemes[1]!.tokens.borderHc)
    expect(contrast(t.borderHc, t.bg)).toBeGreaterThan(contrast(t.borderStrong, t.bg))
    const set = parseThemeJson(JSON.stringify({ ...base, tokens: { ...base.tokens, borderHc: '#556677', borderStrongHc: 'url(x)' } })).tokens
    expect(set.borderHc).toBe('#556677')
    expect(set.borderStrongHc).toBe(t.borderStrongHc)
  })

  it('never defines a token from itself in base.css or tokens.css', async () => {
    const { readFileSync } = await import('node:fs')
    const css = ['./base.css', './tokens.css'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')
    for (const m of css.matchAll(/(--h-[\w-]+)\s*:\s*([^;]+);/g)) expect(m[2], m[1]).not.toMatch(new RegExp(`var\\(\\s*${m[1]}\\s*[,)]`))
    const block = /@media \(prefers-contrast: more\) \{[^}]+\}/.exec(css)![0]
    expect(block).toContain('--h-border: var(--h-border-hc,')
    expect(block).toContain('--h-border-strong: var(--h-border-strong-hc,')
  })
})

describe('menu shadow', () => {
  it('every theme has a smaller shadow for menus, and a theme file may set it', async () => {
    const { themeToCss } = await import('./index.ts')
    for (const theme of builtinThemes) {
      expect(theme.tokens.shadowMd, theme.id).toBeTruthy()
      expect(theme.tokens.shadowMd, theme.id).not.toBe(theme.tokens.shadowLg)
      expect(themeToCss(theme)['--h-shadow-md']).toBe(theme.tokens.shadowMd)
    }
    expect(isSafeTokenValue('shadowMd', '0 1px 2px rgba(0,0,0,0.5), 0 4px 12px #000')).toBe(true)
    expect(isSafeTokenValue('shadowMd', 'url(x)')).toBe(false)
    const t = parseThemeJson('{"id":"x","appearance":"dark","tokens":{"bg":"#000000","text":"#ffffff","accent":"#ff0000","shadowMd":"0 2px 6px rgba(0,0,0,0.6)"}}')
    expect(t.tokens.shadowMd).toBe('0 2px 6px rgba(0,0,0,0.6)')
  })
})

describe('shared controls', () => {
  it('define the checkbox and radio once, from tokens, with every state', async () => {
    const { CONTROLS_CSS } = await import('./controls.ts')
    // No colors of its own (the check mark's mask is black by definition, it only cuts a shape)
    expect(CONTROLS_CSS.replace(/url\("[^"]*"\)/g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i)
    for (const part of ['.h-checkbox', '.h-radio-input', ':hover', ':focus-visible', 'var(--h-focus-ring)', ':disabled', ':checked', "[aria-checked='true']", 'forced-colors'])
      expect(CONTROLS_CSS, part).toContain(part)
    // Opt in by class only: nothing styles a bare input
    for (const sel of CONTROLS_CSS.split('}')
      .map((r) => r.split('{').at(-2) ?? '')
      .filter((x) => x.trim() && !x.includes('@media')))
      expect(sel, sel).toMatch(/\.h-checkbox|\.h-radio-input/)
  })

  it('install once, in the base layer', async () => {
    const { installControls, CONTROLS_CSS } = await import('./controls.ts')
    const made: { dataset: Record<string, string>; textContent: string }[] = []
    const doc = {
      head: { querySelector: () => made[0] ?? null, prepend: (el: (typeof made)[number]) => made.push(el) },
      createElement: () => ({ dataset: {}, textContent: '' }),
    } as unknown as Document
    installControls(doc)
    installControls(doc)
    expect(made).toHaveLength(1)
    expect(made[0]!.dataset.hatch).toBe('controls')
    expect(made[0]!.textContent).toContain(`@layer hatch.base {${CONTROLS_CSS}}`)
    // Without a page (the server building a site) it does nothing
    expect(() => installControls(undefined)).not.toThrow()
  })
})
