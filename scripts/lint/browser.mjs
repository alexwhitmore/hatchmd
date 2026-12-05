// Browser behaviour that makes a page jump, stutter or lose instant back and
// forward. Each rule is a bug Hatch has had or a pattern the browser punishes.
// `node scripts/lint/browser.mjs --self-test` checks the rules themselves.

/** @typedef {{ code: string, message: string, severity: string, filename: string, line: number, column: number }} Diagnostic */

// Properties that make the browser lay the page out again on every frame they change
const LAYOUT =
  'width|height|min-width|min-height|max-width|max-height|top|right|bottom|left|inset|margin(?:-[a-z]+)*|padding(?:-[a-z]+)*|font-size|line-height|letter-spacing|border-width|gap|grid-template-columns|grid-template-rows|flex-basis'
const LAYOUT_PROP = new RegExp(`^(?:${LAYOUT})$`)

const CSS_RULES = {
  fontFace: [
    'browser/font-face',
    'Fonts are declared once, in packages/theme/src/base.css, and boot.ts moves them into document.fonts. A @font-face in a stylesheet is remade, unloaded, whenever any stylesheet is added or removed, and text draws for a frame in a stand-in font.',
  ],
  transitionAll: ['browser/transition-all', '`transition: all` also animates layout and any property added later. Name the properties, and keep to transform, opacity and colors.'],
  transitionLayout: ['browser/animate-layout', 'Animating a layout property lays the page out again on every frame. Animate transform or opacity, or clip-path for a reveal.'],
  lightDark: [
    'browser/light-dark',
    "light-dark() needs Safari 17.5, and an older one drops the whole declaration. Write the light value, then the dark one under [data-appearance='dark'], as base.css does for button shadows.",
  ],
}

/** Where font files may be declared: the theme's base styles, which boot.ts moves into document.fonts */
const FONT_HOME = /^packages\/theme\/src\/base\.css$/

/** Every stylesheet in the repo, the theme's own included */
export const browserCssApplies = (/** @type {string} */ file) => file.endsWith('.css')

/** Turn an offset into a 1-based line and column */
function lineCol(/** @type {string} */ text, /** @type {number} */ index) {
  const before = text.slice(0, index)
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') }
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {Diagnostic[]}
 */
export function browserCssDiagnostics(file, text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
  /** @type {{ index: number, hit: string[] }[]} */
  const hits = []
  if (!FONT_HOME.test(file)) for (const m of clean.matchAll(/@font-face\b/g)) hits.push({ index: m.index ?? 0, hit: CSS_RULES.fontFace })
  for (const m of clean.matchAll(/(?<![-\w])(transition(?:-property)?)\s*:\s*([^;{}]+)/g)) {
    const value = m[2] ?? ''
    // Each comma-separated transition starts with the property it animates
    const props = value.split(/,(?![^(]*\))/).map((part) => part.trim().split(/\s+/)[0] ?? '')
    if (props.includes('all')) hits.push({ index: m.index ?? 0, hit: CSS_RULES.transitionAll })
    else if (props.some((p) => LAYOUT_PROP.test(p))) hits.push({ index: m.index ?? 0, hit: CSS_RULES.transitionLayout })
  }
  for (const m of clean.matchAll(/(?<![-\w])light-dark\(/g)) hits.push({ index: m.index ?? 0, hit: CSS_RULES.lightDark })
  for (const m of clean.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    const body = m[1] ?? ''
    const prop = body.match(new RegExp(`(?<![-\\w])(?:${LAYOUT})\\s*:`))
    if (prop) hits.push({ index: (m.index ?? 0) + m[0].indexOf(body) + (prop.index ?? 0), hit: CSS_RULES.transitionLayout })
  }
  return hits.map(({ index, hit }) => ({ code: hit[0] ?? '', message: hit[1] ?? '', severity: 'error', filename: file, ...lineCol(text, index) }))
}

/** @type {{ code: string, pattern: RegExp, message: string }[]} */
const CODE_RULES = [
  {
    code: 'browser/no-unload',
    pattern: /\b(?:addEventListener|on)\(\s*['"]unload['"]|\bonunload\s*=/g,
    message: "An unload listener turns off the browser's instant back and forward (bfcache). Listen for pagehide, or visibilitychange to save work.",
  },
  {
    code: 'browser/no-document-write',
    pattern: /\bdocument\.write(?:ln)?\(/g,
    message: 'document.write blocks the parser and can wipe the page. Build nodes with createElement, or set textContent.',
  },
  {
    code: 'browser/no-sync-xhr',
    pattern: /\.open\(\s*['"][A-Z]+['"]\s*,[^)]*,\s*false\s*\)/g,
    message: 'A synchronous request freezes the page until it answers. Use fetch.',
  },
]

const CODE_FILE = /^(?:packages|apps)\/[^/]+\/src\/.*(?<!\.test)\.(?:ts|tsx)$/

export const browserCodeApplies = (/** @type {string} */ file) => CODE_FILE.test(file)

/**
 * @param {string} file
 * @param {string} text
 * @returns {Diagnostic[]}
 */
export function browserCodeDiagnostics(file, text) {
  /** @type {Diagnostic[]} */
  const out = []
  for (const r of CODE_RULES) {
    for (const m of text.matchAll(r.pattern)) out.push({ code: r.code, message: r.message, severity: 'error', filename: file, ...lineCol(text, m.index ?? 0) })
  }
  return out
}

if (process.argv.includes('--self-test')) {
  const codes = (/** @type {Diagnostic[]} */ ds) => ds.map((d) => d.code).join(',')
  /** @type {[string, string, string][]} */
  const css = [
    ['packages/app/src/a.css', "@font-face { font-family: 'X'; src: url(x.woff2) }", 'browser/font-face'],
    ['packages/theme/src/base.css', "@font-face { font-family: 'X'; src: url(x.woff2) }", ''],
    ['packages/app/src/a.css', '.a { transition: all var(--h-dur-1) }', 'browser/transition-all'],
    ['packages/app/src/a.css', '.a { transition: opacity var(--h-dur-1), width var(--h-dur-2) }', 'browser/animate-layout'],
    ['packages/app/src/a.css', '.a { transition-property: transform, opacity, background-color }', ''],
    ['packages/app/src/a.css', '.a { transition: border-color var(--h-dur-1) }', ''],
    ['packages/app/src/a.css', '@keyframes grow { from { height: 0 } to { height: 10px } }', 'browser/animate-layout'],
    ['packages/app/src/a.css', '@keyframes fade { from { opacity: 0; transform: translateY(4px) } to { opacity: 1 } }', ''],
    ['packages/app/src/a.css', '/* transition: all */ .a { color: red }', ''],
    ['packages/app/src/a.css', '.a { background: light-dark(var(--h-bg), var(--h-surface-active)) }', 'browser/light-dark'],
    ['packages/app/src/a.css', "[data-appearance='dark'] .a { background: var(--h-surface-active) }", ''],
  ]
  /** @type {[string, string][]} */
  const code = [
    ["addEventListener('unload', save)", 'browser/no-unload'],
    ["addEventListener('pagehide', save)", ''],
    ["addEventListener('beforeunload', warn)", ''],
    ['document.write(html)', 'browser/no-document-write'],
    ["xhr.open('GET', url, false)", 'browser/no-sync-xhr'],
    ["xhr.open('GET', url)", ''],
  ]
  let bad = 0
  for (const [file, text, want] of css) {
    const got = codes(browserCssDiagnostics(file, text))
    if (got === want) continue
    console.error(`FAIL ${file}: ${text}\n  want ${want || 'nothing'}, got ${got || 'nothing'}`)
    bad++
  }
  for (const [text, want] of code) {
    const got = codes(browserCodeDiagnostics('packages/app/src/a.ts', text))
    if (got === want) continue
    console.error(`FAIL ${text}\n  want ${want || 'nothing'}, got ${got || 'nothing'}`)
    bad++
  }
  console.log(bad ? `${bad} failed` : `browser rules: all ${css.length + code.length} cases pass`)
  process.exit(bad ? 1 : 0)
}
