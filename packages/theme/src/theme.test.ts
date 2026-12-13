import { describe, expect, it } from 'vitest'
import { builtinThemes, checkTheme, contrast, deriveTheme, ensureContrast, isSafeTokenValue, moreContrast, parseThemeJson, wantsMoreContrast } from './index.ts'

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

  it('keeps status words readable when a theme picks pale ones', () => {
    const t = deriveTheme({ id: 'sand', name: 'Sand', appearance: 'light', tokens: { bg: '#fbf8f1', text: '#2b2a26', accent: '#7a5c2e', warning: '#f0c050', success: '#8fd19e', danger: '#f4a4a4' } })
    expect(checkTheme(t)).toEqual([])
    expect(contrast(t.tokens.warning, t.tokens.surface)).toBeGreaterThanOrEqual(4.5)
    expect(t.tokens.warning).not.toBe('#f0c050')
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

describe('readable colors keep their hue', () => {
  it('moves only lightness, so a pale accent stays the same color, just darker', async () => {
    const { toOklch } = await import('./index.ts')
    for (const [bg, text, accent, appearance] of [
      ['#ffffff', '#1f2328', '#f5b800', 'light'],
      ['#fdfcf8', '#1f2328', '#7ccf3a', 'light'],
      ['#101216', '#e8e8ea', '#2f6bff', 'dark'],
      ['#141012', '#eeeeee', '#c2185b', 'dark'],
    ] as const) {
      const t = deriveTheme({ id: 'x', name: 'X', appearance, tokens: { bg, text, accent } }).tokens
      const a = toOklch(accent)!
      for (const k of ['link', 'accentText', 'codeText'] as const) {
        const c = toOklch(t[k])!
        expect(contrast(t[k], k === 'codeText' ? t.codeBg : t.bg), `${accent} ${k}`).toBeGreaterThanOrEqual(4.5)
        // Same hue within a couple of degrees, and no duller than half the accent's colorfulness
        expect(Math.abs(((c.h - a.h + 540) % 360) - 180), `${accent} ${k} hue`).toBeLessThan(3)
        expect(c.c, `${accent} ${k} chroma`).toBeGreaterThan(a.c * 0.5)
      }
    }
  })

  it('moves no further than it needs to', () => {
    const fg = ensureContrast('#f5b800', '#ffffff', 4.5, '#000000')
    expect(contrast(fg, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(fg, '#ffffff')).toBeLessThan(4.7)
    expect(ensureContrast('#000000', '#ffffff', 4.5, '#000000')).toBe('#000000')
  })
})

describe('more contrast setting', () => {
  it.each(builtinThemes.map((t) => [t.name, t]))('%s: text reaches AAA, icons and field edges 4.5, lines move up, backgrounds stay', (_n, theme) => {
    const m = moreContrast(theme)
    const t = m.tokens
    expect(checkTheme(m)).toEqual([])
    for (const k of ['textMuted', 'textFaint', 'link'] as const) expect(contrast(t[k], t.bg), k).toBeGreaterThanOrEqual(7)
    expect(contrast(t.textDecorative, t.bg)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(t.borderControl, t.bg)).toBeGreaterThanOrEqual(4.5)
    expect(t.border).toBe(theme.tokens.borderHc)
    expect(t.borderStrong).toBe(theme.tokens.borderStrongHc)
    for (const k of ['bg', 'bgSubtle', 'surface', 'surfaceElevated', 'accent'] as const) expect(t[k], k).toBe(theme.tokens[k])
    expect(m.id).toBe(theme.id)
  })

  it('follows the system only when set to system', () => {
    expect(wantsMoreContrast('system', true)).toBe(true)
    expect(wantsMoreContrast('system', false)).toBe(false)
    expect(wantsMoreContrast('standard', true)).toBe(false)
    expect(wantsMoreContrast('more', false)).toBe(true)
  })
})

describe('readable colors move away from the background', () => {
  it('pushes a color darker on a light page even when it is already darker than the text it moves toward', () => {
    const light = deriveTheme({ id: 'l', name: 'L', appearance: 'light', tokens: { bg: '#f0ece2', text: '#6b6578', accent: '#2f54eb' } })
    expect(contrast(light.tokens.syntaxString, light.tokens.codeBg)).toBeGreaterThanOrEqual(4.5)
    expect(light.tokens.syntaxString).not.toBe('#ffffff')
    expect(contrast(light.tokens.success, light.tokens.surface)).toBeGreaterThanOrEqual(4.5)
    const dark = deriveTheme({ id: 'd', name: 'D', appearance: 'dark', tokens: { bg: '#333842', text: '#9ea7b8', accent: '#f5b544' } })
    expect(contrast(dark.tokens.info, dark.tokens.surface)).toBeGreaterThanOrEqual(4.5)
  })

  it('converts to OKLCH and back without drifting', async () => {
    const { toOklch, fromOklch } = await import('./index.ts')
    for (const c of ['#2f54eb', '#f5b800', '#c2185b', '#808080', '#000000', '#ffffff']) {
      const o = toOklch(c)!
      expect(fromOklch(o.l, o.c, o.h)).toBe(c)
    }
  })

  it('keeps secondary text readable on the app window around the page', async () => {
    const { windowBg } = await import('./index.ts')
    for (const t of builtinThemes)
      for (const theme of [t, moreContrast(t)]) {
        const win = windowBg(theme.tokens, theme.appearance)
        expect(contrast(theme.tokens.textFaint, win), theme.id).toBeGreaterThanOrEqual(theme === t ? 4.5 : 7)
      }
  })
})
