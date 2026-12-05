/**
 * The app's fonts, held by the page itself rather than by its stylesheets.
 *
 * Chrome drops and rebuilds every font a stylesheet declares (@font-face)
 * whenever a stylesheet is added or removed, and the rebuilt ones start out
 * unloaded. Startup adds and removes several (the styles the app adds as it
 * runs, the last frame's copies of them, styles for lazily loaded parts), and
 * after each one text drew for a frame in a stand-in font, a touch smaller and
 * thinner, before the real one came back from the cache: the faint jump on
 * reload. Fonts added through document.fonts aren't tied to any stylesheet and
 * stay loaded, so boot.ts moves the app's own @font-face rules there before the
 * first paint, while a rebuild costs nothing.
 */

/** Each @font-face descriptor and its FontFace name */
const DESCRIPTORS = [
  ['font-style', 'style'],
  ['font-weight', 'weight'],
  ['font-stretch', 'stretch'],
  ['unicode-range', 'unicodeRange'],
  ['font-display', 'display'],
  ['font-feature-settings', 'featureSettings'],
] as const satisfies readonly (readonly [string, keyof FontFaceDescriptors])[]

/** A rule's src with each url() made absolute: a FontFace resolves them against the page, the stylesheet against itself */
export function absoluteSrc(src: string, base: string): string {
  return src.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/g, (_, _q: string, url: string) => `url(${JSON.stringify(new URL(url, base).href)})`)
}

function* fontFaceRules(rules: CSSRuleList): Generator<CSSFontFaceRule> {
  for (const rule of rules) {
    if (rule instanceof CSSFontFaceRule) yield rule
    else if (rule instanceof CSSImportRule) {
      if (rule.styleSheet) yield* fontFaceRules(rule.styleSheet.cssRules)
    } else if ('cssRules' in rule) yield* fontFaceRules((rule as CSSGroupingRule).cssRules)
  }
}

/** Moves the @font-face rules of the page's linked stylesheets into document.fonts. Returns how many it moved */
export function adoptFonts(doc: Document = document): number {
  if (!doc.fonts || typeof FontFace !== 'function') return 0
  let moved = 0
  for (const sheet of doc.styleSheets) {
    let rules: CSSFontFaceRule[]
    try {
      rules = [...fontFaceRules(sheet.cssRules)]
    } catch {
      continue // Another origin's stylesheet: its rules can't be read
    }
    for (const rule of rules) {
      const s = rule.style
      const family = s
        .getPropertyValue('font-family')
        .trim()
        .replace(/^(['"])(.*)\1$/, '$2')
      const src = s.getPropertyValue('src')
      if (!family || !src) continue
      const descriptors: Record<string, string> = {}
      for (const [css, key] of DESCRIPTORS) {
        const v = s.getPropertyValue(css)
        if (v) descriptors[key] = v
      }
      const owner = rule.parentStyleSheet
      try {
        doc.fonts.add(new FontFace(family, absoluteSrc(src, owner?.href ?? doc.baseURI), descriptors))
      } catch {
        continue // A rule the FontFace constructor can't take stays in the stylesheet
      }
      const parent = rule.parentRule ?? owner
      if (parent && 'cssRules' in parent) {
        const list = (parent as CSSGroupingRule | CSSStyleSheet).cssRules
        const at = [...list].indexOf(rule)
        if (at >= 0) (parent as CSSGroupingRule | CSSStyleSheet).deleteRule(at)
      }
      moved++
    }
  }
  return moved
}
