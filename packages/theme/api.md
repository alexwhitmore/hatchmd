# @hatchmd/theme public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/theme

```ts
function applyTheme: (theme: Theme, el?: HTMLElement) => void
function autoTagColor: (key: string) => string
const builtinThemes: Theme[]
const catppuccinMocha: Theme
function checkTheme: (theme: Theme) => ThemeIssue[]
function contrast: (a: string, b: string) => number
const CONTROLS_CSS: string
const cssVars: (vars: Record<string, string>) => string
function deriveTheme: (input: ThemeInput) => Theme
function ensureContrast: (fg: string, bg: string, ratio: number, toward: string) => string
const FOUNDATION: Record<string, string>
const FOUNDATION_DARK: Record<string, string>
const hatchDark: Theme
const hatchLight: Theme
function highContrastBorders: (t: Pick<ThemeTokens, "borderStrong" | "borderControl">) => Pick<ThemeTokens, "borderHc" | "borderStrongHc">
function installControls: (doc?: Document | undefined) => void
function isSafeTokenValue: (key: string, value: string) => boolean
const isTagColor: (id: unknown) => id is string
const midnight: Theme
function mix: (a: string, b: string, t: number) => string
const nord: Theme
const paper: Theme
function parseColor: (c: string) => [number, number, number] | null
function parseThemeJson: (json: string) => Theme
function resolveTheme: (pref: ThemePreference, prefersDark: boolean, themes?: Theme[]) => Theme
const rosePineDawn: Theme
const SYNTAX_KEYS: readonly ["syntaxComment", "syntaxKeyword", "syntaxString", "syntaxNumber", "syntaxFunction", "syntaxType", "syntaxProperty"]
const TAG_COLORS: readonly theme/tag-colors:TagColor[]
interface TagColor
  id: string
  label: string
  light: string
  dark: string
function tagPalette: (theme: Pick<Theme, "appearance" | "tokens">) => Record<string, { text: string; bg: string; }>
interface Theme
  id: string
  name: string
  author?: string | undefined
  appearance: "light" | "dark"
  tokens: ThemeTokens
  fonts?: { text?: "sans" | "serif" | "mono"; } | undefined
interface ThemeInput
  id: string
  name: string
  author?: string | undefined
  appearance: "light" | "dark"
  tokens: Partial<ThemeTokens> & Pick<ThemeTokens, "text" | "accent" | "bg">
  fonts?: { text?: "sans" | "serif" | "mono"; } | undefined
interface ThemeIssue
  pair: string
  ratio: number
  min: number
type ThemePreference = (itself)
function themeToCss: (theme: Theme) => Record<string, string>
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
```
