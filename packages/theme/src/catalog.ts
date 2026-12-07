import type { ThemeTokens } from './core.ts'

/*
 * Every --h-* token, described: what it does, the kind of value it takes, its
 * default and the plain words people use when they mean it ("brand color" is
 * accent, "more room between paragraphs" is gap-block). Agents read this to
 * pick the right token from a request in words, `checkTokens` uses it to check
 * values, and the design tokens export (designTokens.ts) takes its types and
 * descriptions from it. Site styles have the same kind of map in
 * @hatch/publish's STYLE_FIELDS.
 */

/** The kind of value a token takes, named as in the W3C Design Tokens format */
export type TokenType = 'color' | 'shadow' | 'dimension' | 'fontFamily' | 'fontWeight' | 'duration' | 'cubicBezier' | 'number'

/** Where a token sits, for grouping in lists and exports */
export type TokenGroup = 'color' | 'font' | 'size' | 'weight' | 'space' | 'radius' | 'control' | 'shadow' | 'motion' | 'note'

/** One token, described */
export interface TokenInfo {
  /** The CSS custom property, like `--h-accent` */
  name: `--h-${string}`
  /** For colors and shadows a theme sets: its key in a theme file's `tokens`, like `accent` */
  key?: keyof ThemeTokens
  type: TokenType
  group: TokenGroup
  /** What it changes, in plain words */
  does: string
  /** What people say when they mean it, and which way it goes */
  asks?: readonly string[]
  /** The value it has unless something sets it. Colors have none: each theme sets them */
  default?: string
  /** Worked out from other tokens. Set it only to override that */
  derived?: true
}

type Color = readonly [does: string, asks?: readonly string[], type?: TokenType]

// Typed by ThemeTokens, so a new theme color without a description here is a type error
const COLORS: Record<keyof ThemeTokens, Color> = {
  bg: ['Page background, behind notes and the editor', ['background color', 'darker or lighter page']],
  bgSubtle: ['A slightly different background for sidebars and bands', ['sidebar color']],
  surface: ['Cards, inputs, inline code and menus sitting on the page', ['card color', 'input background']],
  surfaceHover: ['A surface under the pointer'],
  surfaceActive: ['A surface while pressed or selected'],
  surfaceElevated: ['Popovers, menus and dialogs', ['menu background', 'popup color']],
  border: ['Hairline dividers and card outlines', ['softer or stronger lines', 'divider color']],
  borderStrong: ['Stronger dividers, like under the header'],
  borderControl: ['Outline of inputs and buttons. Kept at 3:1 contrast with bg'],
  borderHc: ['Hairline dividers when the system asks for more contrast'],
  borderStrongHc: ['Stronger dividers when the system asks for more contrast'],
  text: ['Main text', ['text color', 'darker or softer text']],
  textMuted: ['Secondary text: labels, dates, captions. Kept readable (4.5:1)', ['grey text', 'secondary text']],
  textFaint: ['Hints and placeholders. Kept readable (4.5:1)', ['placeholder color']],
  textDecorative: ['Icons and marks that carry no meaning on their own, like a list bullet'],
  accent: ['The brand color: primary buttons, the caret, checked boxes, the focus ring', ['brand color', 'main color', 'make it green']],
  accentFg: ['Text and icons on top of the accent, like a primary button label'],
  accentText: ['The accent used as text on the page'],
  accentSoft: ['A soft accent fill, like a selected row'],
  accentBorder: ['Outline in the accent, around an accent-filled area'],
  selection: ['Selected text background', ['highlight color when selecting']],
  focus: ['The keyboard focus ring. Defaults to the accent'],
  link: ['Link text. Kept readable (4.5:1)', ['link color']],
  tag: ['#tag text'],
  tagBg: ['#tag chip background'],
  highlight: ['==Marked== text and search hits', ['highlighter color']],
  codeBg: ['Code block and inline code background', ['code background']],
  codeText: ['Plain code text. Kept readable on codeBg'],
  syntaxComment: ['Code comments, on codeBg'],
  syntaxKeyword: ['Code keywords like if and return, on codeBg'],
  syntaxString: ['Code strings, on codeBg'],
  syntaxNumber: ['Code numbers, on codeBg'],
  syntaxFunction: ['Code function names, on codeBg'],
  syntaxType: ['Code type names, on codeBg'],
  syntaxProperty: ['Code property and attribute names, on codeBg'],
  info: ['Info callout text and icons'],
  infoBg: ['Info callout background'],
  infoBorder: ['Info callout outline'],
  warning: ['Warning callout text and icons'],
  warningBg: ['Warning callout background'],
  warningBorder: ['Warning callout outline'],
  danger: ['Error and delete text and icons'],
  dangerBg: ['Error background'],
  dangerBorder: ['Error outline'],
  success: ['Success and tip text and icons'],
  successBg: ['Success background'],
  successBorder: ['Success outline'],
  overlay: ['The dimmed backdrop behind dialogs'],
  shadow: ['A small shadow, under cards that lift', ['flatter (none) or deeper shadows'], 'shadow'],
  shadowMd: ['Shadow under menus and popovers', undefined, 'shadow'],
  shadowLg: ['Shadow under dialogs and toasts', undefined, 'shadow'],
}

const DERIVED_COLORS = new Set<keyof ThemeTokens>([
  'bgSubtle',
  'surface',
  'surfaceHover',
  'surfaceActive',
  'surfaceElevated',
  'border',
  'borderStrong',
  'borderControl',
  'borderHc',
  'borderStrongHc',
  'textMuted',
  'textFaint',
  'textDecorative',
  'accentFg',
  'accentText',
  'accentSoft',
  'accentBorder',
  'selection',
  'focus',
  'link',
  'tag',
  'tagBg',
  'codeBg',
  'codeText',
])

/** `accentSoft` becomes `--h-accent-soft` */
export const tokenName = (key: string): `--h-${string}` => `--h-${key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`

const t = (name: `--h-${string}`, type: TokenType, group: TokenGroup, def: string, does: string, asks?: readonly string[]): TokenInfo => ({
  name,
  type,
  group,
  default: def,
  does,
  ...(asks ? { asks } : {}),
})

// Defaults are the values in tokens.css and editor.css. A test keeps them the same
const OTHERS: readonly TokenInfo[] = [
  t('--h-font-ui', 'fontFamily', 'font', "'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif", 'Typeface of the interface: menus, buttons, labels', [
    'interface font',
  ]),
  t('--h-font-text', 'fontFamily', 'font', 'var(--h-font-ui)', 'Typeface of note text in the editor. A theme’s fonts.text sets it', ['serif notes', 'note font', 'a bookish feel']),
  t('--h-font-serif', 'fontFamily', 'font', "'Source Serif 4 Variable', Charter, 'Iowan Old Style', Georgia, serif", 'The serif face, used when a theme or setting picks serif'),
  t('--h-font-mono', 'fontFamily', 'font', "'JetBrains Mono Variable', ui-monospace, 'SF Mono', Menlo, Consolas, monospace", 'Code, inline code and keyboard keys', ['code font']),
  t('--h-editor-size', 'dimension', 'note', '16px', 'Size of note text. Headings and the gaps between blocks scale with it', ['bigger or smaller note text', 'easier to read (up)']),
  t('--h-gap', 'dimension', 'note', 'calc(var(--h-editor-size, 16px) * 0.75)', 'Space between paragraphs and other blocks of text', ['more room between paragraphs (up)', 'denser notes (down)']),
  t('--h-gap-block', 'dimension', 'note', 'calc(var(--h-editor-size, 16px) * 1.5)', 'Space around big blocks: pictures, tables, code, components', ['more room around pictures and tables']),
  t('--h-gap-heading', 'dimension', 'note', 'calc(var(--h-editor-size, 16px) * 0.35)', 'Space between a heading and the text under it'),
  t('--h-gap-list', 'dimension', 'note', 'var(--h-editor-size, 16px)', 'Indent of list items', ['deeper or shallower list indent']),
  t('--h-measure', 'dimension', 'note', '680px', 'Width of the note’s text column in the app', ['wider or narrower notes', 'shorter lines (down)']),
  ...(['xs', 'sm', 'ui', 'base', 'md', 'lg', 'xl'] as const).map((s, i) =>
    t(
      `--h-text-${s}`,
      'dimension',
      'size',
      `${[11, 12, 13, 14, 15, 18, 22][i]}px`,
      [
        'Smallest interface text: badges, counts',
        'Small interface text: captions, hints',
        'Interface text: menus, buttons, the tree',
        'Body text of panels and dialogs',
        'Larger interface text',
        'Dialog and section titles',
        'Page titles in the interface',
      ][i]!,
    ),
  ),
  t('--h-weight-regular', 'fontWeight', 'weight', '400', 'Regular interface text'),
  t('--h-weight-medium', 'fontWeight', 'weight', '500', 'Emphasized interface text: buttons, selected items'),
  t('--h-weight-note-title', 'fontWeight', 'weight', '700', 'The note title above the text', ['bolder or lighter title']),
  t('--h-weight-note-h1', 'fontWeight', 'weight', '680', '# headings', ['bolder or lighter headings']),
  t('--h-weight-note-h2', 'fontWeight', 'weight', '650', '## headings'),
  t('--h-weight-note-heading', 'fontWeight', 'weight', '600', '### and smaller headings, callout titles'),
  t('--h-weight-note-strong', 'fontWeight', 'weight', '620', '**Bold** text in notes', ['bolder bold']),
  t('--h-weight-note-label', 'fontWeight', 'weight', '550', 'Table header cells'),
  t('--h-weight-note-soft', 'fontWeight', 'weight', '450', 'Inline code and placeholders'),
  ...[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => t(`--h-space-${n}`, 'dimension', 'space', `${n * 4}px`, `Spacing step ${n} of the 4px grid (${n * 4}px), for gaps and padding`)),
  t('--h-radius-xs', 'dimension', 'radius', '4px', 'Corners of small buttons, badges and inline code', ['square corners (0)']),
  t('--h-radius-sm', 'dimension', 'radius', '6px', 'Corners of buttons and fields', ['rounder buttons (up)']),
  t('--h-radius', 'dimension', 'radius', '8px', 'Corners of large buttons, cards, code blocks and pictures', ['rounder or squarer cards']),
  t('--h-radius-lg', 'dimension', 'radius', '10px', 'Corners of menus and dialogs'),
  t('--h-radius-xl', 'dimension', 'radius', '12px', 'Corners of big panels'),
  t('--h-control-sm', 'dimension', 'control', '26px', 'Height of small buttons'),
  t('--h-control', 'dimension', 'control', '30px', 'Height of buttons', ['bigger or smaller buttons']),
  t('--h-control-lg', 'dimension', 'control', '40px', 'Height of large buttons'),
  t('--h-field', 'dimension', 'control', '32px', 'Height of text fields and dropdowns'),
  t('--h-menu-item', 'dimension', 'control', '32px', 'Height of a row in menus and lists', ['roomier or denser menus']),
  t('--h-tap', 'dimension', 'control', '44px', 'Smallest touch target on phones'),
  t('--h-menu-hover', 'color', 'control', 'color-mix(in srgb, var(--h-text) 9%, var(--h-surface-elevated))', 'The highlighted row of a menu, list of suggestions or picker'),
  t(
    '--h-shadow-button',
    'shadow',
    'shadow',
    '0 0 0 1px rgb(0 0 0 / 0.07), 0 1px 1px -1px rgb(0 0 0 / 0.08), 0 2px 2px -1px rgb(0 0 0 / 0.08), inset 0 1px 0 rgb(255 255 255 / 0.9)',
    'A button lit from above: a hairline ring, a soft drop and a top highlight',
    ['flat buttons (none)'],
  ),
  t(
    '--h-shadow-button-primary',
    'shadow',
    'shadow',
    '0 1px 1px -1px rgb(0 0 0 / 0.12), 0 2px 3px -1px rgb(0 0 0 / 0.14), inset 0 1px 0 rgb(255 255 255 / 0.12)',
    'The same light on primary (accent) buttons',
  ),
  t(
    '--h-focus-ring',
    'shadow',
    'shadow',
    '0 0 0 1px var(--h-bg), 0 0 0 3px var(--h-focus), 0 0 0 6px color-mix(in srgb, var(--h-focus) 18%, transparent)',
    'The keyboard focus look: a ring in the focus color, with a gap and a soft halo',
  ),
  t('--h-ease', 'cubicBezier', 'motion', 'cubic-bezier(0.2, 0, 0, 1)', 'The curve things move on as they appear', ['snappier or softer motion']),
  t('--h-ease-exit', 'cubicBezier', 'motion', 'cubic-bezier(0.4, 0, 1, 1)', 'The curve things move on as they leave'),
  t('--h-dur-1', 'duration', 'motion', '100ms', 'Quick changes: hovers, presses', ['faster or slower animations']),
  t('--h-dur-2', 'duration', 'motion', '160ms', 'Menus and popovers opening'),
  t('--h-dur-3', 'duration', 'motion', '220ms', 'Bigger moves: panels and dialogs'),
]

/** Every token a theme, a stylesheet or an agent may set, described */
export const TOKENS: readonly TokenInfo[] = [
  ...Object.entries(COLORS).map(([key, [does, asks, type]]): TokenInfo => ({
    name: tokenName(key),
    key: key as keyof ThemeTokens,
    type: type ?? 'color',
    group: type === 'shadow' ? 'shadow' : 'color',
    does,
    ...(asks ? { asks } : {}),
    ...(DERIVED_COLORS.has(key as keyof ThemeTokens) ? { derived: true as const } : {}),
  })),
  ...OTHERS,
]

const BY_NAME = new Map(TOKENS.map((x) => [x.name, x]))
const BY_KEY = new Map(TOKENS.filter((x) => x.key).map((x) => [x.key!, x]))

/** One token by its CSS name (`--h-accent`) or theme key (`accent`) */
export function tokenInfo(nameOrKey: string): TokenInfo | undefined {
  return BY_NAME.get(nameOrKey as `--h-${string}`) ?? BY_KEY.get(nameOrKey as keyof ThemeTokens)
}

/** The token whose name is closest to a misspelled one, or null */
export function nearestToken(word: string, names: readonly string[] = TOKENS.map((x) => x.name)): string | null {
  let best: string | null = null
  let bestScore = Infinity
  for (const o of names) {
    // Shared start counts most: --h-accent-bg is nearer --h-accent-soft than --h-bg
    let same = 0
    while (same < word.length && word[same] === o[same]) same++
    const score = Math.abs(word.length - o.length) - same * 2
    if (score < bestScore) [best, bestScore] = [o, score]
  }
  return best
}

const stem = (w: string) => w.replace(/(ier|er|est|ing|s)$/, '')

/**
 * The tokens a request in words is most likely about, best first: "rounder
 * cards" finds --h-radius. Matches the asks and what each token does.
 */
export function findTokens(words: string, limit = 5): TokenInfo[] {
  const terms = words.toLowerCase().match(/[a-z]{3,}/g) ?? []
  if (!terms.length) return []
  const wanted = new Set(terms.map(stem))
  return TOKENS.map((x) => {
    const asks =
      (x.asks ?? [])
        .join(' ')
        .toLowerCase()
        .match(/[a-z]{3,}/g) ?? []
    const does = x.does.toLowerCase().match(/[a-z]{3,}/g) ?? []
    const score = asks.filter((w) => wanted.has(stem(w))).length * 2 + does.filter((w) => wanted.has(stem(w))).length + (wanted.has(stem(x.name.slice(4).split('-')[0]!)) ? 1 : 0)
    return { x, score }
  })
    .filter((s) => s.score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.x)
}

/** The whole map as plain text, for an agent's context: every token, its kind, default and asks */
export function tokenGuide(): string {
  const lines = [
    'Hatch design tokens. Set them as CSS variables (`--h-accent: #0a7`), or colors by key in a theme file (`"tokens": { "accent": "#0a7" }`). Prefer the fewest tokens: bg, text and accent drive the rest.',
  ]
  let group = ''
  for (const x of TOKENS) {
    if (x.group !== group) lines.push('', `## ${(group = x.group)}`)
    const extra = [x.key ? `theme key ${x.key}` : '', x.default && x.default.length < 40 ? `default ${x.default}` : '', x.derived ? 'derived' : ''].filter(Boolean).join(', ')
    lines.push(`- ${x.name} (${x.type}${extra ? `; ${extra}` : ''}): ${x.does}${x.asks?.length ? `. Asks: ${x.asks.join('; ')}` : ''}`)
  }
  return lines.join('\n')
}
