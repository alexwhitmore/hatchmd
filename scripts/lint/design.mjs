// Design rules from docs/design-rules.md that a machine can check in CSS.
// Each problem names the rule and the token to use instead.
//
// Token definitions (packages/theme) and the external shadcn demo theme
// (apps/shadcn-demo) are where raw values belong, so they're skipped.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SIZE_TOKENS = ['xs', 'sm', 'ui', 'base', 'md', 'lg', 'xl']
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|(?<![-\w])(?:white|black)(?![-\w])/i
// A shadow from a token, or a ring (no offset, no blur) in a token color
const SHADOW_OK = /^(none|inherit|var\(--h-[\w-]+\)|(inset\s+)?0 0 0 [\d.]+px var\(--h-[\w-]+\))$/
const BEZIER = /cubic-bezier\(([^)]*)\)/g
const COLOR_PROP =
  /^(?:color|[\w-]+-color|background|background-image|border|border-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end)|outline|fill|stroke|text-decoration|column-rule|box-shadow|text-shadow)$/
const SPACING_PROP =
  /^(?:gap|row-gap|column-gap|padding(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|margin(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?)$/
const DATA_COLOR_PROP = /^--(?:h-peer-\d+|h-canvas-[a-z]+|hb-c[1-8])$/
// Documented non-catalog internal color/paint custom properties (also listed in packages/theme/src/catalog.test.ts)
const INTERNAL_COLOR_TOKENS = new Set([
  '--h-on-image',
  '--h-border-field',
  '--h-callout-icon',
  '--h-select-chevron',
  '--h-segmented-edge',
  '--h-range-fill',
  '--h-range-ring',
  '--h-peer',
  '--h-peer-fg',
])
const SPACE_BY_PX = new Map([
  [4, '--h-space-1'],
  [8, '--h-space-2'],
  [12, '--h-space-3'],
  [16, '--h-space-4'],
  [20, '--h-space-5'],
  [24, '--h-space-6'],
  [32, '--h-space-8'],
  [40, '--h-space-10'],
  [48, '--h-space-12'],
])
const Z_TOKEN_RE = /var\(--h-z-(?:sidebar|topbar|popover|modal|toast)(?:\s*,\s*\d+)?\)/

/** @type {Set<string> | null} */
let catalogTokens = null
/** Every `--h-*` token name defined in `packages/theme/src/catalog.ts` (`TOKENS`) */
function knownTokens() {
  if (catalogTokens) return catalogTokens
  const cat = readFileSync(resolve(import.meta.dirname, '../../packages/theme/src/catalog.ts'), 'utf8')
  const names = new Set()
  const colorsBlock = /const COLORS:[\s\S]*?^\}/m.exec(cat)?.[0] ?? ''
  for (const m of colorsBlock.matchAll(/^ {2}([a-zA-Z0-9]+):/gm)) {
    names.add(`--h-${m[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`)
  }
  for (const m of cat.matchAll(/t\(\s*['"](--h-[a-z0-9-]+)['"]/g)) names.add(m[1])
  for (const s of SIZE_TOKENS) names.add(`--h-text-${s}`)
  for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 12]) names.add(`--h-space-${n}`)
  catalogTokens = names
  return names
}

/** Skip token definitions and the external shadcn demo theme */
export const designApplies = (/** @type {string} */ file) => file.endsWith('.css') && !file.startsWith('packages/theme/') && !file.startsWith('apps/shadcn-demo/')

/**
 * Strip fallback values inside `var(--name, fallback)` so a token fallback isn't mistaken for a raw value
 * @param {string} value
 */
function stripVarFallbacks(value) {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    if (value.startsWith('var(', i)) {
      let depth = 1
      let k = i + 4
      let comma = -1
      while (depth > 0 && k < value.length) {
        const c = value[k]
        if (c === '(') depth++
        else if (c === ')') depth--
        else if (c === ',' && depth === 1 && comma === -1) comma = k
        k++
      }
      if (comma !== -1) out += `${value.slice(i, comma)})`
      else out += value.slice(i, k)
      i = k - 1
      continue
    }
    out += value[i]
  }
  return out
}

/**
 * Split a CSS value on whitespace or `/` only outside parentheses
 * @param {string} value
 */
function splitParts(value) {
  /** @type {string[]} */
  const parts = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < value.length; i++) {
    const c = value[i]
    if (c === '(') {
      depth++
      cur += c
    } else if (c === ')') {
      depth = Math.max(0, depth - 1)
      cur += c
    } else if (depth === 0 && /[\s/]/.test(c)) {
      if (cur) {
        parts.push(cur)
        cur = ''
      }
    } else {
      cur += c
    }
  }
  if (cur) parts.push(cur)
  return parts
}

/**
 * Turn a byte offset into a 1-based line and column
 * @param {string} text
 * @param {number} index
 */
function lineCol(text, index) {
  let line = 1
  let last = -1
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      line++
      last = i
    }
  }
  return { line, column: index - last }
}

/**
 * Every `property: value` declaration in a stylesheet, with where it starts
 * @param {string} text
 */
function declarations(text) {
  // Blank out comments, keeping offsets so line numbers stay right
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
  /** @type {{ prop: string, value: string, index: number }[]} */
  const out = []
  const re = /(?<=[{;\s])(-{0,2}[a-z][\w-]*)\s*:\s*([^;{}]+?)\s*(?=;|})/gi
  for (const m of clean.matchAll(re)) {
    // Skip selectors like a:hover { (a colon before a brace, not a value)
    if (/^[\w-]+$/.test(m[2]) && clean[m.index + m[0].length] === '{') continue
    out.push({ prop: m[1].toLowerCase(), value: m[2], index: m.index })
  }
  return out
}

/**
 * @param {string} prop
 * @param {string} value
 * @returns {[string, string][]}
 */
function check(prop, value) {
  /** @type {[string, string][]} */
  const hits = []
  const v = value.toLowerCase()
  const tokens = knownTokens()

  if (prop.startsWith('--')) {
    const noUrl = value.replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi, '')
    if (COLOR.test(noUrl) && !DATA_COLOR_PROP.test(prop)) {
      if (tokens.has(prop)) {
        hits.push([
          'design/unknown-color-token',
          `Custom property \`${prop}\` sets a raw color outside packages/theme (docs/design-rules.md, Color tokens). Theme colors belong in packages/theme/src/core.ts.`,
        ])
      } else {
        hits.push([
          'design/unknown-color-token',
          `Custom property \`${prop}\` defines a raw color without a TOKENS entry (docs/design-rules.md, Color tokens). Use an existing var(--h-*) token, or add it to TOKENS in packages/theme/src/catalog.ts.`,
        ])
      }
    }
    return hits
  }

  if (/(^|-)color$|^background|^border|^outline|^fill$|^stroke$|^caret|^accent|^text-decoration|^column-rule|shadow$/.test(prop)) {
    if (COLOR.test(value)) {
      hits.push([
        'design/no-raw-color',
        `Raw color in \`${prop}\` (docs/design-rules.md, Never: Raw hex colors). Use a theme token such as var(--h-text) or var(--h-border). Missing one? Add it to TOKENS in packages/theme/src/catalog.ts.`,
      ])
    }
  }
  if (COLOR_PROP.test(prop)) {
    for (const m of value.matchAll(/var\((--h-[\w-]+)/g)) {
      const tok = m[1]
      if (!tokens.has(tok) && !INTERNAL_COLOR_TOKENS.has(tok) && !DATA_COLOR_PROP.test(tok)) {
        hits.push([
          'design/unknown-color-token',
          `Color token \`${tok}\` in \`${prop}\` has no TOKENS entry (docs/design-rules.md, Color tokens). Use a token from packages/theme/src/catalog.ts, or add it there.`,
        ])
        break
      }
    }
  }
  if (prop === 'font-weight') {
    if (!/^(var\(--h-weight-(regular|medium|note-[a-z0-9]+)(, ?\d{3})?\)|normal|inherit)$/.test(v)) {
      hits.push([
        'design/font-weight',
        `Font weight \`${value}\` is hardcoded or off the scale (docs/design-rules.md, Type scale). Use var(--h-weight-regular) (400) or var(--h-weight-medium) (500). Text written in a note uses var(--h-weight-note-*).`,
      ])
    }
  }
  if (prop === 'font-size') {
    const token = v.match(/^var\(--h-text-([a-z0-9]+)/)
    const relative = /^(inherit|smaller|larger|[\d.]+(em|%)|calc\(.*em.*\))$/.test(v) || v.startsWith('var(--h-editor-size')
    if (token ? !SIZE_TOKENS.includes(token[1]) : !relative) {
      hits.push(['design/font-size', `Font size \`${value}\` is off the type scale (docs/design-rules.md, Type scale). Use var(--h-text-xs|sm|ui|base|md|lg|xl).`])
    }
  }
  if (prop === 'font') {
    if (/\d(px|rem|pt)/.test(v)) {
      hits.push(['design/font-size', 'The `font` shorthand sets a raw size (docs/design-rules.md, Type scale). Set font-size with a var(--h-text-*) token instead.'])
    }
    if (/\b(bold|bolder|lighter|[1-9]00)\b/.test(v)) {
      hits.push(['design/font-weight', 'The `font` shorthand sets a raw weight (docs/design-rules.md, Type scale). Set font-weight with var(--h-weight-regular) or var(--h-weight-medium) instead.'])
    }
  }
  if (SPACING_PROP.test(prop)) {
    const bare = stripVarFallbacks(v)
    for (const m of bare.matchAll(/(?<![\w.-])(-?\d+(?:\.\d+)?)px\b/g)) {
      const n = Number(m[1])
      const abs = Math.abs(n)
      if (abs <= 2) continue
      const exact = SPACE_BY_PX.get(abs)
      const fix = exact
        ? n < 0
          ? `Use calc(var(${exact}) * -1) (-${abs}px).`
          : `Use var(${exact}) (${abs}px).`
        : 'Use a spacing token on the 4px grid: var(--h-space-1|2|3|4|5|6|8|10|12) (4px to 48px), or 0 / 1px / 2px for hairlines.'
      hits.push(['design/spacing', `Raw spacing \`${m[0]}\` in \`${prop}\` (packages/theme/src/tokens.css, 4px grid). ${fix}`])
      break
    }
  }
  if (prop === 'z-index') {
    const ok = /^(auto|inherit|initial|unset|-1|0|1)$/.test(v) || Z_TOKEN_RE.test(v)
    if (!ok) {
      hits.push(['design/z-index', `Raw z-index \`${value}\` (packages/theme/src/tokens.css). Use a z-index token: var(--h-z-sidebar|topbar|popover|modal|toast), or -1 / 0 / 1 for local stacking.`])
    }
  }
  if (prop.endsWith('radius')) {
    const parts = splitParts(v)
    const ok = parts.every((p) => /^(0|0px|50%|100%|999px|9999px|inherit|var\(--h-radius(?:-(?:xs|sm|lg|xl))?(?:,[^)]+)?\))$/.test(p))
    if (!ok) {
      hits.push(['design/radius', `Corner \`${value}\` is off the scale (docs/design-rules.md, Corners). Use var(--h-radius-xs|sm), var(--h-radius), var(--h-radius-lg|xl), or 50% for round things.`])
    }
  }
  // Activity indicators (a spinner, the sync dot) loop, so their cycle can be long
  if (/^(transition|animation)/.test(prop) && !v.includes('infinite')) {
    // Each transition or animation in the list: its first time is how long it runs,
    // and that comes from a token. A later time is a delay, which may be raw
    let motionHit = false
    for (const part of v.split(/,(?![^(]*\))/)) {
      const first = /(?<![\w-])(\d*\.?\d+)(ms|s)\b|var\(--h-dur/.exec(part)
      if (!first?.[1]) continue
      const ms = Number(first[1]) * (first[2] === 's' ? 1000 : 1)
      if (ms >= 300) {
        hits.push(['design/motion', `\`${first[0]}\` is too slow (docs/design-rules.md, Motion). Interface motion stays under 300ms: var(--h-dur-1|2|3).`])
        motionHit = true
        break
      }
      if (ms > 0) {
        hits.push(['design/motion', `\`${first[0]}\` is a raw duration (docs/design-rules.md, Motion). Use var(--h-dur-1) (100ms), var(--h-dur-2) (160ms) or var(--h-dur-3) (220ms).`])
        motionHit = true
        break
      }
    }
    if (!motionHit) {
      for (const b of v.matchAll(BEZIER)) {
        const [, y1, , y2] = b[1].split(',').map(Number)
        if (y1 < 0 || y1 > 1 || y2 < 0 || y2 > 1) {
          hits.push(['design/motion', `\`${b[0]}\` overshoots (docs/design-rules.md, Motion). No bounce: use var(--h-ease) or var(--h-ease-exit).`])
          break
        }
      }
    }
  }
  if ((prop === 'text-transform' && /uppercase|capitalize/.test(v)) || (prop === 'font-variant' && v.includes('small-caps'))) {
    hits.push(['design/no-caps', 'No caps or small caps (docs/design-rules.md, Never). Sentence case everywhere.'])
  }
  if (/gradient\(/.test(v) && !/^(-webkit-)?mask/.test(prop)) {
    hits.push(['design/no-gradient', 'No decorative gradients (docs/design-rules.md, Never). A fade that says "there is more" goes in mask-image.'])
  }
  if ((prop === 'box-shadow' || prop === 'text-shadow') && !v.split(/,(?![^(]*\))/).every((p) => SHADOW_OK.test(p.trim()))) {
    hits.push(['design/shadow', `Hand-made \`${prop}\` (docs/design-rules.md, Shadows). Only floating things get shadows, and only from tokens: var(--h-shadow-md|lg|button), var(--h-focus-ring).`])
  }
  if (prop === 'filter' && v.includes('drop-shadow')) {
    hits.push(['design/shadow', 'No glows or drop shadows (docs/design-rules.md, Shadows). Use a var(--h-shadow-*) token on something that floats.'])
  }
  return hits
}

/**
 * A selector with `:not(...)` taken out, so `:not(:hover)` doesn't count as hover
 * @param {string} sel
 * @returns {string}
 */
function withoutNot(sel) {
  let out = ''
  for (let i = 0; i < sel.length; i++) {
    if (sel.startsWith(':not(', i)) {
      let depth = 1
      let k = i + 5
      while (depth && k < sel.length) {
        if (sel[k] === '(') depth++
        else if (sel[k] === ')') depth--
        k++
      }
      i = k - 1
      continue
    }
    out += sel[i]
  }
  return out
}

/**
 * The last compound of a selector: the element the rule styles
 * @param {string} sel
 * @returns {string}
 */
function subject(sel) {
  let depth = 0
  let start = 0
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i]
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (depth === 0 && /[\s>+~]/.test(c)) start = i + 1
  }
  return sel.slice(start)
}

/**
 * Hover styles on the element itself go inside `@media (hover: hover) and (pointer: fine)`.
 * A tap on a phone sets :hover and leaves it there, so an ungated hover sticks.
 * Hover on an ancestor that reveals a child (`.row:hover .more`) is allowed: on a
 * phone the tap is how the child shows.
 * @param {string} text
 * @returns {number[]} where each offending selector starts
 */
function hoverProblems(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
  /** @type {string[]} */
  const stack = []
  /** @type {number[]} */
  const out = []
  let from = 0
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]
    if (c === '{') {
      const prelude = clean.slice(from, i).trim()
      stack.push(prelude)
      const gated = stack.some((p) => p.startsWith('@') && /hover|pointer/.test(p))
      const keyframes = stack.some((p) => p.startsWith('@keyframes'))
      if (!prelude.startsWith('@') && !gated && !keyframes) {
        const sels = prelude.split(/,(?![^(]*\))/)
        if (sels.some((s) => withoutNot(subject(s.trim())).includes(':hover') && !/:is\([^)]*:hover/.test(s))) {
          out.push(from + (clean.slice(from, i).length - clean.slice(from, i).trimStart().length))
        }
      }
      from = i + 1
    } else if (c === '}') {
      stack.pop()
      from = i + 1
    } else if (c === ';') {
      from = i + 1
    }
  }
  return out
}

const HOVER = ['design/hover-gate', 'Hover styles go inside @media (hover: hover) and (pointer: fine), or a tap on a phone leaves them stuck.']

/**
 * Design problems in one stylesheet, shaped like oxlint's JSON diagnostics
 * @param {string} file
 * @param {string} text
 */
export function designDiagnostics(file, text) {
  const hits = hoverProblems(text).map((index) => ({ index, hit: HOVER }))
  for (const d of declarations(text)) {
    for (const hit of check(d.prop, d.value)) {
      hits.push({ index: Number(d.index), hit })
    }
  }
  const out = []
  for (const { index, hit } of hits) {
    const { line, column } = lineCol(text, index)
    out.push({ code: hit[0], message: hit[1], severity: 'error', filename: file, line, column })
  }
  return out
}
