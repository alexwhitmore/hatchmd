// Design rules from docs/design-rules.md that a machine can check in CSS.
// Each problem names the rule and the token to use instead.
//
// Token definitions (custom properties, and everything in packages/theme) are
// where raw values belong, so they're skipped.

const SIZE_TOKENS = ['xs', 'sm', 'ui', 'base', 'md', 'lg', 'xl']
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|(?<![-\w])(?:white|black)(?![-\w])/i
// A shadow from a token, or a ring (no offset, no blur) in a token color
const SHADOW_OK = /^(none|inherit|var\(--h-[\w-]+\)|(inset\s+)?0 0 0 [\d.]+px var\(--h-[\w-]+\))$/
const BEZIER = /cubic-bezier\(([^)]*)\)/g

/** Skip token definitions: the theme package defines the tokens everything else reads */
export const designApplies = (/** @type {string} */ file) => file.endsWith('.css') && !file.startsWith('packages/theme/')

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
 */
function check(prop, value) {
  const v = value.toLowerCase()
  if (prop.startsWith('--')) return null

  if (/(^|-)color$|^background|^border|^outline|^fill$|^stroke$|^caret|^accent|^text-decoration|^column-rule|shadow$/.test(prop)) {
    if (COLOR.test(value)) {
      return ['design/no-raw-color', `Raw color in \`${prop}\`. Use a theme token such as var(--h-text) or var(--h-border). Missing one? Add it in packages/theme.`]
    }
  }
  if (prop === 'font-weight') {
    if (!/^(var\(--h-weight-(regular|medium|note-[a-z0-9]+)(, ?\d{3})?\)|400|500|normal|inherit)$/.test(v)) {
      return [
        'design/font-weight',
        `Font weight \`${value}\` is off the scale. The interface uses 400 and 500 only: var(--h-weight-regular) or var(--h-weight-medium). Text written in a note uses var(--h-weight-note-*).`,
      ]
    }
  }
  if (prop === 'font-size') {
    const token = v.match(/^var\(--h-text-([a-z0-9]+)/)
    const relative = /^(inherit|smaller|larger|[\d.]+(em|%)|calc\(.*em.*\))$/.test(v) || v.startsWith('var(--h-editor-size')
    if (token ? !SIZE_TOKENS.includes(token[1]) : !relative) {
      return ['design/font-size', `Font size \`${value}\` is off the type scale. Use var(--h-text-xs|sm|ui|base|md|lg|xl).`]
    }
  }
  if (prop === 'font' && /\d(px|rem|pt)/.test(v)) {
    return ['design/font-size', `The \`font\` shorthand sets a raw size. Set font-size with a var(--h-text-*) token instead.`]
  }
  if (prop.endsWith('radius')) {
    const parts = v.split(/[\s/]+/).filter(Boolean)
    const ok = parts.every((p) => /^(0|0px|50%|100%|999px|9999px|inherit|var\(--h-radius[\w-]*\)|var\(--h-radius[\w-]*,.*\))$/.test(p))
    if (!ok) {
      return ['design/radius', `Corner \`${value}\` is off the scale. Use var(--h-radius-xs|sm), var(--h-radius), var(--h-radius-lg|xl), or 50% for round things.`]
    }
  }
  // Activity indicators (a spinner, the sync dot) loop, so their cycle can be long
  if (/^(transition|animation)/.test(prop) && !v.includes('infinite')) {
    // Each transition or animation in the list: its first time is how long it runs,
    // and that comes from a token. A later time is a delay, which may be raw
    for (const part of v.split(/,(?![^(]*\))/)) {
      const first = /(?<![\w-])(\d*\.?\d+)(ms|s)\b|var\(--h-dur/.exec(part)
      if (!first?.[1]) continue
      const ms = Number(first[1]) * (first[2] === 's' ? 1000 : 1)
      if (ms >= 300) {
        return ['design/motion', `\`${first[0]}\` is too slow. Interface motion stays under 300ms: var(--h-dur-1|2|3).`]
      }
      if (ms > 0) {
        return ['design/motion', `\`${first[0]}\` is a raw duration. Use var(--h-dur-1) (100ms), var(--h-dur-2) (160ms) or var(--h-dur-3) (220ms).`]
      }
    }
    for (const b of v.matchAll(BEZIER)) {
      const [, y1, , y2] = b[1].split(',').map(Number)
      if (y1 < 0 || y1 > 1 || y2 < 0 || y2 > 1) {
        return ['design/motion', `\`${b[0]}\` overshoots. No bounce: use var(--h-ease) or var(--h-ease-exit).`]
      }
    }
  }
  if ((prop === 'text-transform' && /uppercase|capitalize/.test(v)) || (prop === 'font-variant' && v.includes('small-caps'))) {
    return ['design/no-caps', 'No caps or small caps. Sentence case everywhere.']
  }
  if (/gradient\(/.test(v) && !/^(-webkit-)?mask/.test(prop)) {
    return ['design/no-gradient', 'No decorative gradients. A fade that says "there is more" goes in mask-image.']
  }
  if ((prop === 'box-shadow' || prop === 'text-shadow') && !v.split(/,(?![^(]*\))/).every((p) => SHADOW_OK.test(p.trim()))) {
    return ['design/shadow', `Hand-made \`${prop}\`. Only floating things get shadows, and only from tokens: var(--h-shadow-md|lg|button), var(--h-focus-ring).`]
  }
  if (prop === 'filter' && v.includes('drop-shadow')) {
    return ['design/shadow', 'No glows or drop shadows. Use a var(--h-shadow-*) token on something that floats.']
  }
  return null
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
    const hit = check(d.prop, d.value)
    if (hit) hits.push({ index: Number(d.index), hit })
  }
  const out = []
  for (const { index, hit } of hits) {
    const { line, column } = lineCol(text, index)
    out.push({ code: hit[0], message: hit[1], severity: 'error', filename: file, line, column })
  }
  return out
}
