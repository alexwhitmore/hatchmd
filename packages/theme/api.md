# @hatchmd/theme public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/theme

```ts
function applyTheme: (theme: theme/core:Theme, el?: HTMLElement) => void
function autoTagColor: (key: string) => string
const builtinThemes: theme/core:Theme[]
const catppuccinMocha: theme/core:Theme
function checkTheme: (theme: theme/core:Theme) => theme/core:ThemeIssue[]
function checkTokens: (values: Record<string, string>, { appearance }?: { appearance?: "light" | "dark"; }) => theme/checkTokens:TokenProblem[]
function contrast: (a: string, b: string) => number
type ContrastPreference = theme/core:ContrastPreference
const CONTROLS_CSS: string
const cssVars: (vars: Record<string, string>) => string
function deriveTheme: (input: theme/core:ThemeInput) => theme/core:Theme
const DESIGN_TOKENS_EXTENSION: "md.hatch"
type DesignTokens = theme/designTokens:DesignTokens
function ensureContrast: (fg: string, bg: string, ratio: number, toward: string) => string
function findTokens: (words: string, limit?: number) => theme/catalog:TokenInfo[]
const FOUNDATION: Record<string, string>
const FOUNDATION_DARK: Record<string, string>
function fromDesignTokens: (file: theme/designTokens:DesignTokens) => theme/designTokens:ImportedTokens
function fromOklch: (l: number, c: number, h: number) => string
const hatchDark: theme/core:Theme
const hatchLight: theme/core:Theme
function highContrastBorders: (t: Pick<theme/core:ThemeTokens, "borderStrong" | "borderControl">) => Pick<theme/core:ThemeTokens, "borderHc" | "borderStrongHc">
interface ImportedTokens
  tokens: Partial<theme/core:ThemeTokens>
  vars: Record<string, string>
  meta: { id?: string; name?: string; appearance?: "light" | "dark"; author?: string; }
  unused: string[]
  problems: theme/checkTokens:TokenProblem[]
function installControls: (doc?: Document | undefined) => void
function isDesignTokens: (raw: unknown) => raw is theme/designTokens:DesignTokens
function isSafeTokenValue: (key: string, value: string) => boolean
const isTagColor: (id: unknown) => id is string
const midnight: theme/core:Theme
function mix: (a: string, b: string, t: number) => string
function moreContrast: (theme: theme/core:Theme) => theme/core:Theme
function nearestToken: (word: string, names?: readonly string[]) => string | null
const nord: theme/core:Theme
const paper: theme/core:Theme
function parseColor: (c: string) => [number, number, number] | null
function parseThemeJson: (json: string) => theme/core:Theme
function parseThemeObject: (parsed: unknown) => theme/core:Theme
function resolveTheme: (pref: theme/core:ThemePreference, prefersDark: boolean, themes?: theme/core:Theme[]) => theme/core:Theme
const rosePineDawn: theme/core:Theme
const SYNTAX_KEYS: readonly ["syntaxComment", "syntaxKeyword", "syntaxString", "syntaxNumber", "syntaxFunction", "syntaxType", "syntaxProperty"]
const TAG_COLORS: readonly theme/tag-colors:TagColor[]
interface TagColor
  id: string
  label: string
  light: string
  dark: string
function tagPalette: (theme: Pick<theme/core:Theme, "appearance" | "tokens">, ratio?: number) => Record<string, { text: string; bg: string; }>
interface Theme
  id: string
  name: string
  author?: string | undefined
  appearance: "light" | "dark"
  tokens: theme/core:ThemeTokens
  fonts?: { text?: "sans" | "serif" | "mono"; } | undefined
const THEME_SCHEMA_FILE: ".hatch/theme.schema.json"
interface ThemeInput
  id: string
  name: string
  author?: string | undefined
  appearance: "light" | "dark"
  tokens: Partial<theme/core:ThemeTokens> & Pick<theme/core:ThemeTokens, "text" | "accent" | "bg">
  fonts?: { text?: "sans" | "serif" | "mono"; } | undefined
interface ThemeIssue
  pair: string
  ratio: number
  min: number
type ThemePreference = theme/core:ThemePreference
function themeSchema: () => Record<string, unknown>
function themeToCss: (theme: theme/core:Theme) => Record<string, string>
interface ThemeTokens
  bg: string
  bgSubtle: string
  surface: string
  surfaceHover: string
  surfaceActive: string
  surfaceElevated: string
  border: string
  borderStrong: string
  borderControl: string
  borderHc: string
  borderStrongHc: string
  text: string
  textMuted: string
  textFaint: string
  textDecorative: string
  accent: string
  accentFg: string
  accentText: string
  accentSoft: string
  accentBorder: string
  selection: string
  focus: string
  link: string
  tag: string
  tagBg: string
  highlight: string
  codeBg: string
  codeText: string
  syntaxComment: string
  syntaxKeyword: string
  syntaxString: string
  syntaxNumber: string
  syntaxFunction: string
  syntaxType: string
  syntaxProperty: string
  info: string
  infoBg: string
  infoBorder: string
  warning: string
  warningBg: string
  warningBorder: string
  danger: string
  dangerBg: string
  dangerBorder: string
  success: string
  successBg: string
  successBorder: string
  overlay: string
  shadow: string
  shadowMd: string
  shadowLg: string
function toDesignTokens: (theme?: theme/core:Theme) => theme/designTokens:DesignTokens
type TokenGroup = theme/catalog:TokenGroup
function tokenGuide: () => string
function tokenInfo: (nameOrKey: string) => theme/catalog:TokenInfo | undefined
interface TokenInfo
  name: `--h-${string}`
  key?: keyof theme/core:ThemeTokens | undefined
  type: theme/catalog:TokenType
  group: theme/catalog:TokenGroup
  does: string
  asks?: readonly string[] | undefined
  default?: string | undefined
  derived?: true | undefined
const tokenName: (key: string) => `--h-${string}`
interface TokenProblem
  token: string
  problem: string
const TOKENS: readonly theme/catalog:TokenInfo[]
type TokenType = theme/catalog:TokenType
function toOklch: (c: string) => { l: number; c: number; h: number; } | null
const wantsMoreContrast: (pref: theme/core:ContrastPreference, systemMore: boolean) => boolean
function windowBg: (t: Pick<theme/core:ThemeTokens, "bgSubtle" | "text">, appearance: "light" | "dark") => string
```
