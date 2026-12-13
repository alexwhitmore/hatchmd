// Themes are plain data. Every color in the app reads from these tokens, so a
// community theme is a JSON file. Only bg, text and accent are required; the
// rest is derived and then checked for contrast.

import { contrast, ensureContrast, mix, parseColor } from './color.ts'

/** Every color a theme sets. Components read these as `--h-*` custom properties. */
export interface ThemeTokens {
  /** Page background */
  bg: string
  /** Slightly different background for sidebars and bands */
  bgSubtle: string
  /** Cards, inputs and menus */
  surface: string
  /** Surface while hovered */
  surfaceHover: string
  /** Surface while pressed or selected */
  surfaceActive: string
  /** Popovers and dialogs */
  surfaceElevated: string
  /** Hairline dividers */
  border: string
  /** Stronger dividers */
  borderStrong: string
  /** Outline of inputs and buttons */
  borderControl: string
  /** Hairline dividers when the system asks for more contrast. Derived unless a theme sets it. */
  borderHc: string
  /** Stronger dividers when the system asks for more contrast. Derived unless a theme sets it. */
  borderStrongHc: string
  /** Main text */
  text: string
  /** Secondary text */
  textMuted: string
  /** Hints and placeholders */
  textFaint: string
  /** Icons and marks that carry no meaning on their own */
  textDecorative: string
  /** Brand color for primary buttons and highlights */
  accent: string
  /** Text on top of the accent */
  accentFg: string
  /** Accent used as text on bg */
  accentText: string
  /** Soft accent fill */
  accentSoft: string
  /** Accent outline */
  accentBorder: string
  /** Selected text background */
  selection: string
  /** Keyboard focus ring */
  focus: string
  /** Link text */
  link: string
  /** Tag text */
  tag: string
  /** Tag chip background */
  tagBg: string
  /** Search and mark highlight */
  highlight: string
  /** Code background */
  codeBg: string
  /** Plain code text */
  codeText: string
  /** Code block colors, one per kind of token. Read on codeBg. */
  syntaxComment: string
  syntaxKeyword: string
  syntaxString: string
  syntaxNumber: string
  syntaxFunction: string
  syntaxType: string
  syntaxProperty: string
  /** Info text and icons */
  info: string
  /** Info background */
  infoBg: string
  /** Info outline */
  infoBorder: string
  /** Warning text and icons */
  warning: string
  /** Warning background */
  warningBg: string
  /** Warning outline */
  warningBorder: string
  /** Error text and icons */
  danger: string
  /** Error background */
  dangerBg: string
  /** Error outline */
  dangerBorder: string
  /** Success text and icons */
  success: string
  /** Success background */
  successBg: string
  /** Success outline */
  successBorder: string
  /** Backdrop behind dialogs */
  overlay: string
  /** Small shadow */
  shadow: string
  /** Shadow under menus and popovers */
  shadowMd: string
  /** Shadow under dialogs and other big floating things */
  shadowLg: string
}

/** The token keys used for code block colors, in a stable order. */
export const SYNTAX_KEYS = ['syntaxComment', 'syntaxKeyword', 'syntaxString', 'syntaxNumber', 'syntaxFunction', 'syntaxType', 'syntaxProperty'] as const satisfies readonly (keyof ThemeTokens)[]

/** A complete theme. It is plain data, so a community theme can be a JSON file. */
export interface Theme {
  /** Unique id, for example "nord" */
  id: string
  /** Name shown in Appearance settings */
  name: string
  /** Who made it */
  author?: string
  /** Whether it is a light or dark theme. Sets the browser's color scheme. */
  appearance: 'light' | 'dark'
  /** All colors */
  tokens: ThemeTokens
  /** Typeface for note text. Defaults to sans. */
  fonts?: { text?: 'sans' | 'serif' | 'mono' }
}

/** The default light theme. */
export const hatchLight: Theme = {
  id: 'hatch-light',
  name: 'Hatch Light',
  author: 'Hatch',
  appearance: 'light',
  tokens: {
    bg: '#ffffff',
    bgSubtle: '#fafafa',
    surface: '#f5f5f5',
    surfaceHover: '#f0f0f0',
    surfaceActive: '#e8e8e8',
    surfaceElevated: '#ffffff',
    border: '#e8e8e8',
    borderStrong: '#d4d4d4',
    borderControl: '#8a8a8a',
    borderHc: '#bebebe',
    borderStrongHc: '#afafaf',
    text: '#171717',
    textMuted: '#525252',
    textFaint: '#6b6b6b',
    textDecorative: '#a3a3a3',
    accent: '#c8441b',
    accentFg: '#ffffff',
    accentText: '#b13a13',
    accentSoft: '#fcf4f1',
    accentBorder: '#f3d3c6',
    selection: 'rgba(200, 68, 27, 0.16)',
    focus: '#c8441b',
    link: '#b13a13',
    tag: '#6941c6',
    tagBg: '#f2effb',
    highlight: 'rgba(250, 204, 21, 0.38)',
    codeBg: '#f5f5f5',
    codeText: '#a33a12',
    syntaxComment: '#6b6b6b',
    syntaxKeyword: '#b13a13',
    syntaxString: '#13773a',
    syntaxNumber: '#1d5fd1',
    syntaxFunction: '#6941c6',
    syntaxType: '#8a5300',
    syntaxProperty: '#0e6a75',
    info: '#1d5fd1',
    infoBg: '#f2f6fe',
    infoBorder: '#d3e1fb',
    warning: '#9a5b00',
    warningBg: '#fdf8ec',
    warningBorder: '#f3e1b5',
    danger: '#b42318',
    dangerBg: '#fdf2f2',
    dangerBorder: '#f6d0cd',
    success: '#13773a',
    successBg: '#f0f9f3',
    successBorder: '#cbe8d5',
    overlay: 'rgba(17, 17, 22, 0.20)',
    shadow: '0 1px 1px -0.5px rgba(0,0,0,0.06), 0 2px 3px -1px rgba(0,0,0,0.05)',
    shadowMd: '0 0 0 1px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.04), 0 4px 12px rgba(0,0,0,0.08)',
    shadowLg: '0 0 0 1px rgba(0,0,0,0.04), 0 0 4px rgba(0,0,0,0.04), 0 0 10px rgba(0,0,0,0.04), 0 0 24px rgba(0,0,0,0.05), 0 0 80px rgba(0,0,0,0.08)',
  },
}

/** The default dark theme. */
export const hatchDark: Theme = {
  id: 'hatch-dark',
  name: 'Hatch Dark',
  author: 'Hatch',
  appearance: 'dark',
  tokens: {
    bg: '#0e0e0e',
    bgSubtle: '#0a0a0a',
    surface: '#171717',
    surfaceHover: '#212121',
    surfaceActive: '#2a2a2a',
    surfaceElevated: '#1a1a1a',
    border: '#262626',
    borderStrong: '#363636',
    borderControl: '#737373',
    borderHc: '#484848',
    borderStrongHc: '#555555',
    text: '#f5f5f5',
    textMuted: '#d4d4d4',
    textFaint: '#a3a3a3',
    textDecorative: '#5c5c5c',
    accent: '#f26b3f',
    accentFg: '#1a0b05',
    accentText: '#ff9370',
    accentSoft: '#2a1812',
    accentBorder: '#4a2619',
    selection: 'rgba(242, 107, 63, 0.28)',
    focus: '#f26b3f',
    link: '#ff9370',
    tag: '#b9a8ff',
    tagBg: '#25232f',
    highlight: 'rgba(250, 204, 21, 0.24)',
    codeBg: '#171717',
    codeText: '#ffa587',
    syntaxComment: '#a3a3a3',
    syntaxKeyword: '#ff9370',
    syntaxString: '#6ad394',
    syntaxNumber: '#79b0ff',
    syntaxFunction: '#c2b2ff',
    syntaxType: '#f5b544',
    syntaxProperty: '#5ec8d4',
    info: '#6ea8ff',
    infoBg: '#141c2b',
    infoBorder: '#22324f',
    warning: '#f5b544',
    warningBg: '#221b0e',
    warningBorder: '#43331a',
    danger: '#ff8a80',
    dangerBg: '#2a1515',
    dangerBorder: '#4d2424',
    success: '#5fd68a',
    successBg: '#11231a',
    successBorder: '#1f4230',
    overlay: 'rgba(0, 0, 0, 0.55)',
    shadow: '0 1px 2px rgba(0,0,0,0.5)',
    shadowMd: '0 0 0 1px rgba(255,255,255,0.07), 0 1px 2px rgba(0,0,0,0.2), 0 4px 12px rgba(0,0,0,0.3)',
    shadowLg: '0 0 0 1px rgba(255,255,255,0.07), 0 0 4px rgba(0,0,0,0.08), 0 0 10px rgba(0,0,0,0.12), 0 0 24px rgba(0,0,0,0.16), 0 0 80px rgba(0,0,0,0.2)',
  },
}

/**
 * Border colors for `prefers-contrast: more`. Dividers move one step up:
 * a hairline lands a little past borderStrong, and a strong divider lands
 * halfway to the control border. Lines get clearer but stay quieter than fields.
 */
export function highContrastBorders(t: Pick<ThemeTokens, 'borderStrong' | 'borderControl'>): Pick<ThemeTokens, 'borderHc' | 'borderStrongHc'> {
  return { borderHc: mix(t.borderStrong, t.borderControl, 0.3), borderStrongHc: mix(t.borderStrong, t.borderControl, 0.5) }
}

// -- Community themes ---------------------------------------------------------------

/** What `deriveTheme` takes: only bg, text and accent are required. */
export interface ThemeInput {
  /** Unique id */
  id: string
  /** Name shown in Appearance settings */
  name: string
  /** Who made it */
  author?: string
  /** Light or dark, which decides the colors that get derived */
  appearance: 'light' | 'dark'
  /** The colors you set. Anything left out is derived. */
  tokens: Partial<ThemeTokens> & Pick<ThemeTokens, 'bg' | 'text' | 'accent'>
  /** Typeface for note text */
  fonts?: Theme['fonts']
}

/** Status colors that are also text: each must read on the page, on a surface and on its own tint */
const STATUS_KEYS = ['info', 'warning', 'danger', 'success'] as const

/** Fill in every token a partial theme leaves out, from its bg, text and accent. */
export function deriveTheme(input: ThemeInput): Theme {
  const base = input.appearance === 'dark' ? hatchDark.tokens : hatchLight.tokens
  const { bg, accent } = input.tokens
  const dark = input.appearance === 'dark'
  // Body text that fails AA is lifted well past it, leaving room for the softer greys
  const text = contrast(input.tokens.text, bg) >= 4.5 ? input.tokens.text : ensureContrast(input.tokens.text, bg, 7, dark ? '#ffffff' : '#000000')
  const m = (t: number) => mix(bg, text, t)
  const surfaceHover = input.tokens.surfaceHover ?? m(0.07)
  const derived: ThemeTokens = {
    ...base,
    bg,
    text,
    accent,
    bgSubtle: m(dark ? -0.02 : 0.03),
    surface: m(0.05),
    surfaceHover,
    surfaceActive: m(0.1),
    surfaceElevated: dark ? m(0.06) : bg,
    border: m(0.1),
    borderStrong: m(0.16),
    borderControl: ensureContrast(m(0.45), bg, 3, text),
    textMuted: ensureContrast(mix(text, bg, 0.3), bg, 4.5, text),
    textFaint: ensureContrast(mix(text, bg, 0.42), surfaceHover, 4.5, text),
    textDecorative: m(0.35),
    accentFg: contrast('#ffffff', accent) >= 4.5 ? '#ffffff' : dark ? mix(bg, '#000000', 0.6) : '#ffffff',
    accentText: ensureContrast(accent, mix(bg, accent, 0.07), 4.5, text),
    accentSoft: mix(bg, accent, 0.07),
    accentBorder: mix(bg, accent, 0.22),
    selection: `color-mix(in srgb, ${accent} ${dark ? 28 : 16}%, transparent)`,
    focus: accent,
    link: ensureContrast(accent, bg, 4.5, text),
    tag: ensureContrast(base.tag, mix(bg, base.tag, 0.08), 4.5, text),
    tagBg: mix(bg, base.tag, 0.08),
    codeBg: m(0.05),
    codeText: ensureContrast(accent, m(0.05), 4.5, text),
  }
  const t = { ...derived, ...input.tokens, text }
  // Repair pass: whatever the theme author set, meaningful text stays readable
  const win = windowBg(t, input.appearance)
  t.textMuted = ensureContrast(t.textMuted, t.bgSubtle, 4.5, text)
  t.textMuted = ensureContrast(t.textMuted, t.bg, 4.5, text)
  t.textMuted = ensureContrast(t.textMuted, win, 4.5, text)
  t.textFaint = ensureContrast(t.textFaint, t.surfaceHover, 4.5, text)
  t.textFaint = ensureContrast(t.textFaint, win, 4.5, text)
  t.link = ensureContrast(t.link, t.bg, 4.5, text)
  t.tag = ensureContrast(t.tag, t.tagBg, 4.5, text)
  t.codeText = ensureContrast(t.codeText, t.codeBg, 4.5, text)
  // Code colors start from the built-in palette, nudged until they read on this theme's code background
  // A color the contrast check can't read (#rgba, hsl, transparent) falls back to Hatch's own
  for (const k of SYNTAX_KEYS) t[k] = ensureContrast(parseColor(t[k]) && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb)/i.test(t[k].trim()) ? t[k] : base[k], t.codeBg, 4.5, text)
  // Status words (2 over, $36 left, Saved) read on the page, a card's header and their own tint
  for (const k of STATUS_KEYS) for (const on of [t[`${k}Bg`], t.surface, t.bg]) t[k] = ensureContrast(t[k], on, 4.5, text)
  t.borderControl = ensureContrast(t.borderControl, t.bg, 3, text)
  // The base theme's values would be the wrong colors here: work them out from this theme's own borders
  const hc = highContrastBorders(t)
  t.borderHc = input.tokens.borderHc ?? hc.borderHc
  t.borderStrongHc = input.tokens.borderStrongHc ?? hc.borderStrongHc
  if (contrast(t.accentFg, t.accent) < 4.5) {
    const light = '#ffffff'
    const darkFg = mix(bg, '#000000', 0.7)
    t.accentFg = contrast(light, t.accent) >= contrast(darkFg, t.accent) ? light : darkFg
    if (contrast(t.accentFg, t.accent) < 4.5) t.accent = ensureContrast(t.accent, t.accentFg, 4.5, t.accentFg === light ? '#000000' : '#ffffff')
  }
  return { id: input.id, name: input.name, ...(input.author ? { author: input.author } : {}), appearance: input.appearance, tokens: t, ...(input.fonts ? { fonts: input.fonts } : {}) }
}

/** One color pair that fails its contrast minimum. */
export interface ThemeIssue {
  /** The two tokens, for example "text on bg" */
  pair: string
  /** The contrast the theme has */
  ratio: number
  /** The contrast it needs */
  min: number
}

/**
 * The app window's color around the page panel (packages/app/src/styles/43-panel.css):
 * the quiet background, a step deeper in light themes so the page reads as raised.
 * The sidebar's text sits on it, so it is checked like any other background.
 */
export function windowBg(t: Pick<ThemeTokens, 'bgSubtle' | 'text'>, appearance: 'light' | 'dark'): string {
  return appearance === 'light' ? mix(t.bgSubtle, t.text, 0.03) : t.bgSubtle
}

/** Contrast lint: the pairs from the design review that must pass. */
export function checkTheme(theme: Theme): ThemeIssue[] {
  const t = theme.tokens
  const pairs: [string, string, string, number][] = [
    ['text on bg', t.text, t.bg, 4.5],
    ['textMuted on bg', t.textMuted, t.bg, 4.5],
    ['textMuted on bgSubtle', t.textMuted, t.bgSubtle, 4.5],
    ['textFaint on bg', t.textFaint, t.bg, 4.5],
    ['textFaint on surfaceHover', t.textFaint, t.surfaceHover, 4.5],
    ['textMuted on the window', t.textMuted, windowBg(t, theme.appearance), 4.5],
    ['textFaint on the window', t.textFaint, windowBg(t, theme.appearance), 4.5],
    ['link on bg', t.link, t.bg, 4.5],
    ['accentFg on accent', t.accentFg, t.accent, 4.5],
    ['tag on tagBg', t.tag, t.tagBg, 4.5],
    ['codeText on codeBg', t.codeText, t.codeBg, 4.5],
    ...SYNTAX_KEYS.map((k): [string, string, string, number] => [`${k} on codeBg`, t[k], t.codeBg, 4.5]),
    ...STATUS_KEYS.flatMap((k): [string, string, string, number][] => [
      [`${k} on bg`, t[k], t.bg, 4.5],
      [`${k} on surface`, t[k], t.surface, 4.5],
      [`${k} on ${k}Bg`, t[k], t[`${k}Bg`], 4.5],
    ]),
    ['borderControl on bg', t.borderControl, t.bg, 3],
    ['focus on bg', t.focus, t.bg, 3],
  ]
  return pairs.map(([pair, fg, bg, min]) => ({ pair, ratio: Math.round(contrast(fg, bg) * 100) / 100, min })).filter((p) => p.ratio < p.min)
}

const COLOR = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\(\s*[\d.]+(?:deg)?%?(?:\s*[,\s/]\s*[\d.]+%?){2,3}\s*\)|transparent)$/i
const SHADOW_PART = /^(?:inset\s+)?(?:-?[\d.]+(?:px)?\s+){2,3}(?:-?[\d.]+(?:px)?\s+)?(?:#[0-9a-f]{3,8}|rgba?\([\d.,\s%]+\))$/i

/**
 * Only plain colors (and plain box-shadows for shadow tokens) are accepted.
 * No functions beyond rgb/hsl, no escapes, so a theme can't load URLs or
 * images or break out of its custom property.
 */
export function isSafeTokenValue(key: string, value: string): boolean {
  const v = value.trim()
  if (!v || v.length > 300 || /[\\;{}<>"'`]|url|image|expression|@/i.test(v)) return false
  if (key === 'shadow' || key === 'shadowMd' || key === 'shadowLg') return v.split(/,(?![^(]*\))/).every((part) => SHADOW_PART.test(part.trim()))
  return COLOR.test(v)
}

// -- Contrast -----------------------------------------------------------------------

/** How much contrast the interface uses. "system" follows the OS (prefers-contrast: more). */
export type ContrastPreference = 'system' | 'standard' | 'more'

/**
 * The same theme with more contrast, for people who need it. Works on any
 * theme, built in or written by someone, because it only moves lightness:
 * text and links keep their hue, the backgrounds stay put. Body and secondary
 * text reach 7:1 (WCAG AAA), icons 4.5:1, dividers move one step up and field
 * edges read at 4.5:1. A color that can't get there gets as close as it can.
 */
export function moreContrast(theme: Theme): Theme {
  const t = { ...theme.tokens }
  const dark = theme.appearance === 'dark'
  const far = dark ? '#ffffff' : '#000000'
  const reach = (k: keyof ThemeTokens, ratio: number, ...on: string[]) => {
    for (const bg of on) t[k] = ensureContrast(t[k], bg, ratio, far)
  }
  reach('text', 15, t.bg, t.bgSubtle, t.surface, windowBg(t, theme.appearance))
  // The window takes a little of the text's color, so it is worked out again with the stronger text
  for (const k of ['textMuted', 'textFaint'] as const) reach(k, 7, t.bg, t.bgSubtle, t.surfaceHover, windowBg(t, theme.appearance))
  reach('textDecorative', 4.5, t.bg, t.bgSubtle)
  for (const k of ['link', 'accentText'] as const) reach(k, 7, t.bg, t.accentSoft)
  reach('tag', 7, t.tagBg, t.bg)
  reach('codeText', 7, t.codeBg)
  for (const k of SYNTAX_KEYS) reach(k, 7, t.codeBg)
  for (const k of STATUS_KEYS) reach(k, 7, t[`${k}Bg`], t.surface, t.bg)
  t.border = t.borderHc
  t.borderStrong = t.borderStrongHc
  reach('borderControl', 4.5, t.bg)
  reach('focus', 4.5, t.bg)
  return { ...theme, tokens: t }
}

/** Whether a contrast preference asks for more, given whether the OS does. */
export const wantsMoreContrast = (pref: ContrastPreference, systemMore: boolean) => pref === 'more' || (pref === 'system' && systemMore)

// -- Built-in community-style themes ---------------------------------------------------

/** Nord palette theme (dark). */
export const nord = /* @__PURE__ */ deriveTheme({
  id: 'nord',
  name: 'Nord',
  author: 'Arctic Ice Studio palette',
  appearance: 'dark',
  tokens: { bg: '#2e3440', text: '#eceff4', accent: '#88c0d0', bgSubtle: '#292e39', textFaint: '#9aa5bb', link: '#8fbcbb', tag: '#b48ead', codeText: '#ebcb8b' },
})

/** Rose Pine Dawn palette theme (light). */
export const rosePineDawn = /* @__PURE__ */ deriveTheme({
  id: 'rose-pine-dawn',
  name: 'Rosé Pine Dawn',
  author: 'Rosé Pine palette',
  appearance: 'light',
  tokens: { bg: '#faf4ed', text: '#575279', accent: '#b4637a', bgSubtle: '#f4ede8', tag: '#907aa9', link: '#286983' },
})

/** Catppuccin Mocha palette theme (dark). */
export const catppuccinMocha = /* @__PURE__ */ deriveTheme({
  id: 'catppuccin-mocha',
  name: 'Catppuccin Mocha',
  author: 'Catppuccin palette',
  appearance: 'dark',
  tokens: { bg: '#1e1e2e', text: '#cdd6f4', accent: '#cba6f7', bgSubtle: '#181825', link: '#89b4fa', tag: '#f5c2e7', codeText: '#fab387' },
})

/** Warm paper-like light theme. */
export const paper = /* @__PURE__ */ deriveTheme({
  id: 'paper',
  name: 'Paper',
  author: 'Hatch',
  appearance: 'light',
  tokens: { bg: '#fbfaf7', text: '#2b2a26', accent: '#2f6f5e', bgSubtle: '#f4f2ec' },
  fonts: { text: 'serif' },
})

/** Deep blue dark theme. */
export const midnight = /* @__PURE__ */ deriveTheme({
  id: 'midnight',
  name: 'Midnight',
  author: 'Hatch',
  appearance: 'dark',
  tokens: { bg: '#0b0d12', text: '#e6e8ee', accent: '#7aa2ff', bgSubtle: '#080a0e' },
})

/** Every theme that ships with the app. */
export const builtinThemes: Theme[] = [hatchLight, hatchDark, paper, midnight, nord, rosePineDawn, catppuccinMocha]

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

/**
 * The chevron a select draws, as a background image: the icon set's
 * chevronDown at 12px (the same stroke an Icon of that size gets), in the
 * theme's muted text color. A background can't use currentColor, so each
 * theme carries its own. The color is a token value, checked safe before it gets here.
 */
function selectChevron(color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9L12 15L18 9"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** CSS custom properties for a theme, e.g. `--h-text-muted`. */
export function themeToCss(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {}
  for (const [k, v] of Object.entries(theme.tokens) as [string, string][]) vars[`--h-${kebab(k)}`] = v
  vars['--h-select-chevron'] = selectChevron(theme.tokens.textMuted)
  const font = theme.fonts?.text
  vars['--h-font-text'] = font === 'serif' ? 'var(--h-font-serif)' : font === 'mono' ? 'var(--h-font-mono)' : 'var(--h-font-ui)'
  return vars
}

function setThemeColor(doc: Document, color: string) {
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = doc.createElement('meta')
    meta.name = 'theme-color'
    doc.head.append(meta)
  }
  meta.content = color
}

/** Apply in one style write, with transitions off for a frame so colors don't animate. */
export function applyTheme(theme: Theme, el: HTMLElement = document.documentElement) {
  const css = Object.entries(themeToCss(theme))
    .map(([k, v]) => `${k}:${v}`)
    .join(';')
  el.classList.add('h-no-transition')
  el.style.cssText = css + `;color-scheme:${theme.appearance}`
  el.dataset.appearance = theme.appearance
  // The phone's status bar and browser bar take the page's own background
  if (el === el.ownerDocument.documentElement) setThemeColor(el.ownerDocument, theme.tokens.bg)
  // Checkboxes and radios look the same everywhere: their rules ride along with the theme
  installControls(el.ownerDocument)
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('h-no-transition')))
}

/** The theme setting: "system" follows the OS, anything else is a theme id. */
export type ThemePreference = 'system' | (string & {})

/** Resolve a preference ("system" or a theme id) to a theme. */
export function resolveTheme(pref: ThemePreference, prefersDark: boolean, themes: Theme[] = builtinThemes): Theme {
  if (pref === 'system') return prefersDark ? hatchDark : hatchLight
  return themes.find((t) => t.id === pref) ?? hatchLight
}
import { installControls } from './controls.ts'
