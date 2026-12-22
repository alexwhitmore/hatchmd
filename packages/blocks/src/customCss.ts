import { builtinThemes, FOUNDATION, themeToCss } from '@hatch/theme'

/**
 * A component's CSS: scoped to the component, and checked so it may only use
 * the theme's colors and fonts, never load anything or reach outside its box.
 * See custom.ts for the rest of the component.
 */

/** How big a component's parts may be */
/** `more` lets one list run longer (moreItems, drawn moreStep at a time) and the drawing grow to moreOutput */
export const LIMITS = { template: 20_000, css: 20_000, keys: 30, items: 100, depth: 32, output: 200_000, moreItems: 1000, moreStep: 50, moreOutput: 500_000 }
/** A problem in a component's template or CSS, shown to its author */
export class TemplateError extends Error {}

/** Every --h-* token a component may read: each theme's colors, plus sizes, corners, shadows and timing */
export const THEME_TOKENS: readonly string[] = /* @__PURE__ */ (() =>
  [...new Set([...Object.keys(themeToCss(builtinThemes[0]!)), ...Object.keys(FOUNDATION), '--h-font-ui', '--h-font-mono'])].filter((t) => t !== '--h-font-text' && t !== '--h-select-chevron').sort())()
const TOKEN_SET = /* @__PURE__ */ new Set(THEME_TOKENS)

function nearest(word: string, options: readonly string[]): string | null {
  let best: string | null = null
  let bestScore = Infinity
  for (const o of options) {
    // Shared start counts most: --h-accent-bg is nearer --h-accent-soft than --h-bg
    let same = 0
    while (same < word.length && word[same] === o[same]) same++
    const score = Math.abs(word.length - o.length) - same * 2
    if (score < bestScore) [best, bestScore] = [o, score]
  }
  return best
}

// ----------------------------------------------------------------------------

/** Properties that paint a color or pick a font: only theme tokens and plain keywords there */
const COLORISH =
  /^(color|background|background-color|background-image|border|border-(top|right|bottom|left|block|inline)(-start|-end)?(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|column-rule|column-rule-color|text-decoration|text-decoration-color|text-emphasis|text-emphasis-color|font|font-family|scrollbar-color|-{2}.*)$/
/** Words allowed in those properties. A color name ("red") is not one of them */
const PLAIN_WORDS = /* @__PURE__ */ new Set(
  /* @__PURE__ */ 'none solid dashed dotted double groove ridge inset outset hidden transparent currentcolor inherit initial unset revert in srgb srgb-linear oklab oklch display-p3 hsl shorter longer increasing decreasing thin medium thick auto no-repeat repeat repeat-x repeat-y round space cover contain center top bottom left right padding-box border-box content-box text linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient to at circle ellipse closest-side closest-corner farthest-side farthest-corner underline overline line-through wavy from-font fixed scroll local var calc min max clamp color-mix normal italic bold bolder lighter small-caps'.split(
    ' ',
  ),
)
const BANNED_FN = /\b(url|image|image-set|cross-fade|element|paint|src|expression|env|attr)\s*\(/i
const COLOR_FN = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|light-dark)\s*\(/i

/** Find the top-level `{ }` groups in CSS text */
function groups(css: string): { head: string; body: string }[] {
  const out: { head: string; body: string }[] = []
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    if (open < 0) {
      if (css.slice(i).trim()) throw new TemplateError(`"${css.slice(i).trim().slice(0, 40)}" isn't inside a rule`)
      break
    }
    let depth = 1
    let j = open + 1
    while (j < css.length && depth) {
      if (css[j] === '{') depth++
      else if (css[j] === '}') depth--
      j++
    }
    if (depth) throw new TemplateError('A "{" in the CSS is never closed')
    out.push({ head: css.slice(i, open).trim(), body: css.slice(open + 1, j - 1) })
    i = j
  }
  return out
}

function scopeSelector(sel: string, root: string): string {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i <= sel.length; i++) {
    const c = sel[i]
    if (c === '(') depth++
    else if (c === ')') depth--
    else if ((c === ',' && !depth) || i === sel.length) {
      parts.push(sel.slice(start, i).trim())
      start = i + 1
    }
  }
  return parts
    .map((p) => {
      if (!p) throw new TemplateError('A selector is empty')
      if (/^&[^\s>+~]/.test(p) && !/^&:(hover|focus-within)$/.test(p))
        throw new TemplateError(`"${p}": the component's own box only takes "&", "&:hover" and "&:focus-within". Put a class on an element inside it`)
      // "& ~ x" or "~ x" picks the component's siblings: the rest of the note, outside the component
      if (/^(?:&\s*)?[+~]/.test(p)) throw new TemplateError(`The selector "${p}" reaches outside the component`)
      if (/[{};@\\<]|\/\*/.test(p) || /(^|[\s>+~,(])(:root|html|body)\b/i.test(p)) throw new TemplateError(`The selector "${p}" reaches outside the component`)
      // & is the component's own box
      return p.startsWith('&') ? root + p.slice(1) : `${root} ${p}`
    })
    .join(', ')
}

/** What a rule on the component's own box ("&") may set: its look, never where it sits or whether it is clipped */
const ROOT_PROPS =
  /^(padding(-.*)?|background(-color)?|border(-.*)?|outline(-.*)?|color|font-size|font-weight|font-style|line-height|text-align|display|gap|row-gap|column-gap|grid-template-columns|grid-template-rows|flex-direction|flex-wrap|align-items|justify-content|place-items|max-width|min-height|cursor|opacity|transition|-{2}.*)$/

function checkDeclarations(body: string, root = false): string {
  if (/[{}]/.test(body)) throw new TemplateError("Rules can't nest, except inside @media or @container")
  return body
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const m = /^(-{0,2}[a-zA-Z][a-zA-Z0-9-]*)\s*:\s*([\s\S]+)$/.exec(d)
      if (!m) throw new TemplateError(`"${d.slice(0, 40)}" isn't a CSS declaration`)
      const prop = m[1]!.toLowerCase()
      const value = m[2]!.trim()
      if (/!\s*important/i.test(value)) throw new TemplateError(`"${prop}" uses !important. Components don't need it: their rules already apply only to them`)
      if (root && !ROOT_PROPS.test(prop)) throw new TemplateError(`"${prop}" can't be set on the component's own box ("&"). Put it on an element inside it`)
      for (const m of value.matchAll(/var\(\s*(--h-[a-zA-Z0-9-]*)/g)) {
        if (!TOKEN_SET.has(m[1]!)) throw new TemplateError(`"${m[1]}" isn't a theme token${nearest(m[1]!, THEME_TOKENS) ? `. Did you mean ${nearest(m[1]!, THEME_TOKENS)}?` : ''}`)
      }
      // content may be one piece of quoted text, with \2014 style escapes. Never a "<", so it can't end a <style>
      const quoted = prop === 'content' && /^("([^"\\<\n]|\\[0-9a-fA-F]{1,6} ?)*"|'([^'\\<\n]|\\[0-9a-fA-F]{1,6} ?)*')$/.test(value)
      if (/["']/.test(value) && !quoted) throw new TemplateError(prop === 'content' ? '"content" takes one piece of quoted text, like "—" or "\\2014"' : 'Only "content" can have quoted text')
      if (!quoted && (BANNED_FN.test(value) || /[\\<>@]/.test(value))) throw new TemplateError(`"${prop}" uses something components can't: no url(), attr(), backslashes or "<"`)
      if (COLORISH.test(prop)) {
        if (/#[0-9a-f]{3,8}\b/i.test(value) || COLOR_FN.test(value)) throw new TemplateError(`"${prop}" should use the theme's colors, like var(--h-text) or var(--h-accent)`)
        const words =
          value
            .replace(/var\(\s*--[a-zA-Z0-9-]+/g, '')
            .replace(/(^|[^a-zA-Z-])-?\d*\.?\d+[a-z%]*/gi, '$1')
            .match(/[a-zA-Z][a-zA-Z-]*/g) ?? []
        const bad = words.find((w) => !PLAIN_WORDS.has(w.toLowerCase()))
        if (bad) throw new TemplateError(`"${prop}: ${value}" should use the theme's ${/font/.test(prop) ? 'fonts, like var(--h-font-ui)' : 'colors, like var(--h-text)'} instead of "${bad}"`)
      }
      return `${prop}: ${value}`
    })
    .join('; ')
}

/** Check a component's CSS and scope every rule to it */
export function scopeCss(name: string, css: string): string {
  if (css.length > LIMITS.css) throw new TemplateError(`The CSS is too long (over ${LIMITS.css / 1000}k characters)`)
  // Two classes, so a component's rules outrank the note's own (".h-editor blockquote") and the reset in customBlocksCss
  const root = `.hb-custom.hb-x-${name}`
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
  // A comment left open would swallow every rule after it in the page's stylesheet
  if (/\/\*|\*\//.test(clean)) throw new TemplateError('A CSS comment ("/*") is never closed')
  const rules = (list: { head: string; body: string }[], nested: boolean): string =>
    list
      .map(({ head, body }) => {
        if (head.startsWith('@')) {
          // @container sizes rows to the component's own width (an element inside it with container-type), not the window's
          const at = /^@(media|container)\s+([^{};]+)$/i.exec(head)
          if (!at || nested) throw new TemplateError(`"${head.split(/\s/)[0]}" isn't allowed. Only @media or @container, one level deep`)
          if (/[\\<>@"']|url\(/i.test(at[2]!)) throw new TemplateError(`That @${at[1]!.toLowerCase()} rule has something components can't use`)
          return `@${at[1]!.toLowerCase()} ${at[2]!.trim()} { ${rules(groups(body), true)} }`
        }
        const parts = head.split(',').map((x) => x.trim())
        return `${scopeSelector(head, root)} { ${checkDeclarations(
          body,
          parts.some((x) => x.startsWith('&') && !/^&\s*[>+~\s]/.test(x)),
        )} }`
      })
      .join('\n')
  return rules(groups(clean), false)
}
