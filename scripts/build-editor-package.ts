/**
 * Builds @hatch/editor as a package another app can install: one ESM bundle
 * with Hatch's own packages inside it, ProseMirror, KaTeX and Mermaid as
 * ordinary dependencies, the stylesheet, a default theme, and type
 * declarations. Output goes to packages/editor/dist (git-ignored).
 *
 *   pnpm --filter @hatch/editor build:package   (or: npx tsx scripts/build-editor-package.ts)
 *   cd packages/editor/dist && npm pack     # a tarball to try in a fresh app
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin, transform } from 'esbuild'
import { CONTROLS_CSS, FOUNDATION, FOUNDATION_DARK, hatchDark, hatchLight, themeToCss } from '../packages/theme/src/index.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkgDir = join(root, 'packages/editor')
const dist = join(pkgDir, 'dist')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { version: string; description: string; dependencies: Record<string, string> }

/** Third-party packages stay imports; Hatch's own are bundled in */
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@hatch/'))

/** Vite's `?inline` CSS imports, as plain strings, so the bundle needs no Vite */
/**
 * KaTeX's stylesheet comes from the app's own katex package: its bundler imports
 * the CSS and ships the fonts as files, and an app that already uses KaTeX loads
 * it once. Without a bundler the import fails quietly and math draws without
 * KaTeX's fonts until the page links katex.min.css
 */
const sharedKatexCss: Plugin = {
  name: 'shared-katex-css',
  setup(b) {
    b.onLoad({ filter: /packages[\\/]editor[\\/]src[\\/]katexStyle\.ts$/ }, () => ({
      contents: "export async function katexStyle() { try { await import('katex/dist/katex.min.css') } catch {} return '' }",
      loader: 'js',
    }))
  },
}

const inlineCss: Plugin = {
  name: 'inline-css',
  setup(b) {
    b.onResolve({ filter: /\?inline$/ }, (a) => ({ path: a.path.replace(/\?inline$/, ''), namespace: 'inline-css', pluginData: a.resolveDir }))
    b.onLoad({ filter: /.*/, namespace: 'inline-css' }, (a) => {
      const file = execFileSync('node', ['-e', `process.stdout.write(require.resolve(${JSON.stringify(a.path)}))`], { cwd: a.pluginData as string, encoding: 'utf8' })
      // Fonts the CSS points at (KaTeX's) go inside it as data: URLs, so they load wherever the page is served from.
      // Only woff2, which every browser the editor supports reads; it only loads with the first equation
      const css = readFileSync(file, 'utf8').replace(/url\((fonts\/[^)]+\.woff2)\)(\s*format\("woff2"\))?(,\s*url\([^)]+\)(\s*format\("[a-z]+"\))?)*/g, (_m, font: string) => {
        const data = readFileSync(join(dirname(file), font)).toString('base64')
        return `url(data:font/woff2;base64,${data}) format("woff2")`
      })
      return { contents: css, loader: 'text' }
    })
  },
}

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

// Styles, scoped to Hatch's own classes so the rest of the host page doesn't change:
//  - theme.css: Hatch's tokens (spacing, type, light and dark colors) as --h-* variables
//  - ui.css: the controls the editor draws (toolbar buttons, menus, tooltips, task boxes, other people's carets)
//  - editor.css: the note itself
//  - style.css: all three, the one import most pages need
const block = (sel: string, vars: Record<string, string>) =>
  `${sel} {\n${Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n')}\n}\n`
const baseCss = readFileSync(join(root, 'packages/theme/src/tokens.css'), 'utf8')
// The tokens that aren't colors (fonts, z-order, durations, sizes), without base.css's page reset or font downloads
const baseRoot = /^:root \{[\s\S]*?^\}/m.exec(baseCss)![0]
const contrast = /^@media \(prefers-contrast: more\) \{[\s\S]*?^\}/m.exec(baseCss)![0]
const light = { ...FOUNDATION, ...themeToCss(hatchLight) }
const dark = { ...FOUNDATION_DARK, ...themeToCss(hatchDark) }
// Only variables, so nothing on the host page changes. Light unless an ancestor says otherwise:
// .dark or data-theme="dark" (the usual switches), or data-theme="system" to follow the system
const themeCss =
  `/* Hatch's tokens as CSS variables. Light by default; .dark or data-theme="dark" on an ancestor for dark, data-theme="system" to follow the system. Override any --h-* variable to restyle. */\n` +
  baseRoot.replace(/^:root/, ':root, :host') +
  '\n' +
  block(':root, :host', light) +
  block(':root:where(.dark, [data-theme="dark"]), :where(.dark, [data-theme="dark"])', dark) +
  `@media (prefers-color-scheme: dark) {\n${block(':root:where([data-theme="system"]), :where([data-theme="system"])', dark)}}\n` +
  block(':root:where(.light, [data-theme="light"]), :where(.light, [data-theme="light"])', light) +
  contrast +
  '\n'

/**
 * Keep only the rules that style Hatch's own elements: every selector in a
 * rule must name a .h- class (or the tag), so nothing else on the host page
 * changes. At-rules are filtered inside; @keyframes stay.
 */
/** A selector list split at its own commas, not the ones inside :is(...) or :where(...) */
function splitSelectors(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let k = 0; k < list.length; k++) {
    const c = list[k]
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(list.slice(from, k).trim())
      from = k + 1
    }
  }
  out.push(list.slice(from).trim())
  return out.filter(Boolean)
}

function ownRules(css: string, drawn: (cls: string) => boolean = () => true): string {
  // A rule for one of Hatch's classes, and only when the editor's code can draw every Hatch class it names
  // Classes inside :is(...) or :where(...) are alternatives, so those stay
  const outside = (sel: string) => sel.replace(/\((?:[^()]|\([^()]*\))*\)/g, '')
  const own = (sel: string) => /\.h-|hatch-editor/.test(sel) && [...outside(sel).matchAll(/\.(h-[\w-]+)/g)].every((m) => drawn(m[1]!))
  let out = ''
  let i = 0
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open === -1) break
    const head = text.slice(i, open).trim()
    // Find the matching close brace
    let depth = 1
    let j = open + 1
    while (j < text.length && depth) {
      if (text[j] === '{') depth++
      else if (text[j] === '}') depth--
      j++
    }
    const body = text.slice(open + 1, j - 1)
    if (head.startsWith('@keyframes') || head.startsWith('@font-face')) out += `${head} {${body}}\n`
    else if (head.startsWith('@')) {
      const inner = ownRules(body, drawn)
      if (inner.trim()) out += `${head} {\n${inner}}\n`
    } else {
      const kept = splitSelectors(head).filter(own)
      if (kept.length) out += `${kept.join(', ')} {${body}}\n`
    }
    i = j
  }
  return out
}

// The app resets every button on the page (base.css). Here only the editor's own controls are reset, so the host page's buttons keep their look.
// `html body` lifts the reset above a page's own `button { }` rules (0,0,3) while any class rule of Hatch's (0,1,0) still wins
const ownControls = ':where(.h-editor, .h-toolbar, .h-menu, .h-popover, .h-tooltip, .h-slash, .h-block-handles, .h-table-tools)'
const ownButton = `button:where([class^='h-'], [class*=' h-'])`
const controlsReset = `hatch-editor { display: block; }
${ownControls}, ${ownControls} *, ${ownControls} *::before, ${ownControls} *::after { box-sizing: border-box; }
html body :where(${ownButton}, ${ownControls} button) { font: inherit; color: inherit; letter-spacing: inherit; background: none; border: 0; padding: 0; cursor: pointer; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
html body :where(${ownButton}, ${ownControls} button):disabled { cursor: default; }
html body :where(${ownControls} input, ${ownControls} textarea) { font: inherit; color: inherit; letter-spacing: inherit; }
:where(${ownControls}) :focus-visible { outline: 2px solid var(--h-focus); outline-offset: 2px; }
:where(.h-editor) ::selection { background: var(--h-selection); }
/* The browser's list markers, which a page's reset (Tailwind's preflight) may have taken away */
.h-editor ul { list-style-type: disc; }
.h-editor ul ul { list-style-type: circle; }
.h-editor ul ul ul { list-style-type: square; }
.h-editor ol { list-style-type: decimal; }
.h-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`
// The app's stylesheets have rules for its whole interface (graph, settings, pickers). A dry build lists
// every source file the package reaches, and only rules whose Hatch classes appear in them are kept
const entryPoints = { index: join(pkgDir, 'src/index.ts'), element: join(pkgDir, 'src/element.ts'), react: join(pkgDir, 'src/react.ts') }
const dry = await build({
  entryPoints,
  outdir: dist,
  bundle: true,
  splitting: true,
  format: 'esm',
  write: false,
  metafile: true,
  external: [...external, 'react'],
  define: { __HATCH_EDITOR_CSS__: '""' },
  plugins: [sharedKatexCss, inlineCss],
  logLevel: 'silent',
})
const sources = Object.keys(dry.metafile.inputs)
  .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !f.includes('node_modules'))
  .map((f) => readFileSync(resolve(f), 'utf8'))
  .join('\n')
// Class names put together in code, like `h-pin-${side}` or 'h-wikilink' + kind
const builtFrom = [...sources.matchAll(/(h-[\w-]*?)(?:\$\{|['"`]\s*\+)/g)].map((m) => m[1]!).filter((p) => p.length > 3)
const drawn = (cls: string) => sources.includes(cls) || builtFrom.some((p) => cls.startsWith(p))
const appStyles = (f: string) => readFileSync(join(root, 'packages/app/src/styles', f), 'utf8')
const uiCss = `/* The controls the editor draws. The same rules as the Hatch app, only the ones for its own elements. */\n${controlsReset}\n${ownRules(
  [CONTROLS_CSS, appStyles('01-buttons.css'), appStyles('08-menus.css'), appStyles('28-live.css'), readFileSync(join(root, 'packages/plugins/src/plugins.css'), 'utf8')].join('\n'),
  drawn,
)}`
const editorCss = readFileSync(join(pkgDir, 'src/editor.css'), 'utf8')
writeFileSync(join(dist, 'theme.css'), themeCss)
writeFileSync(join(dist, 'ui.css'), uiCss)
writeFileSync(join(dist, 'editor.css'), editorCss)
// Not in cascade layers: a host page's layered reset (Tailwind's base) would beat any layer of ours.
// Every rule is scoped to Hatch's classes, and the styles go first in <head>, so the page's own rules for those classes still win
// Minified: it rides in the JS (below) and most pages link it as is
const styleCss = (await transform(`${themeCss}\n${uiCss}\n${editorCss}`, { loader: 'css', minify: true, target: ['chrome111', 'firefox113', 'safari16.4'] })).code
writeFileSync(join(dist, 'style.css'), `/* Everything @hatch/editor needs: tokens, controls and the note */\n${styleCss}`)

const result = await build({
  entryPoints,
  outdir: dist,
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  // katex/mermaid's own imports and their ?inline CSS stay lazy
  external: [...external, 'react'],
  // The whole stylesheet rides in the bundle, so createEditor can put it in the page (styles.ts)
  define: { __HATCH_EDITOR_CSS__: JSON.stringify(styleCss) },
  plugins: [sharedKatexCss, inlineCss],
  metafile: true,
  legalComments: 'none',
  logLevel: 'warning',
})

// Type declarations: emit for every file the entry reaches, then point @hatch/* imports at their emitted copies
const types = join(dist, 'types')
execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(pkgDir, 'tsconfig.package.json'), '--outDir', types], { cwd: root, stdio: 'inherit' })
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
for (const file of walk(types).filter((f) => f.endsWith('.d.ts'))) {
  let text = readFileSync(file, 'utf8')
  // Only in import and export statements: a doc comment's example keeps the name people install
  text = text.replace(/(from\s+|import\()(['"])@hatch\/([a-z-]+)(\/[^'"]*)?\2/g, (_m, lead: string, q: string, name: string, sub: string | undefined) => {
    let rel = relative(dirname(file), join(types, name, 'src', sub ? sub.slice(1).replace(/\.(ts|css)$/, '') : 'index'))
    if (!rel.startsWith('.')) rel = `./${rel}`
    return `${lead}${q}${rel}.js${q}`
  })
  // Declarations keep `.ts` in relative imports (allowImportingTsExtensions); consumers want `.js`
  text = text.replace(/(from\s+|import\()(['"])(\.[^'"]+)\.ts\2/g, '$1$2$3.js$2')
  writeFileSync(file, text)
}
const entryTypes = (name: string) => `./types/editor/src/${name}.d.ts`

// Libraries an app often has already get the wider range publish.json lists, so npm shares the app's copy
const compatible = (JSON.parse(readFileSync(join(root, 'scripts/publish.json'), 'utf8')) as { compatible?: Record<string, string> }).compatible ?? {}
const deps = Object.fromEntries(external.map((d) => [d, compatible[d] ?? pkg.dependencies[d]!]))
writeFileSync(
  join(dist, 'package.json'),
  JSON.stringify(
    {
      name: '@hatch/editor',
      version: pkg.version,
      description: pkg.description,
      type: 'module',
      // element.js defines <hatch-editor> when imported
      sideEffects: ['*.css', './element.js'],
      exports: {
        '.': { types: entryTypes('index'), default: './index.js' },
        './element': { types: entryTypes('element'), default: './element.js' },
        './react': { types: entryTypes('react'), default: './react.js' },
        './style.css': './style.css',
        './theme.css': './theme.css',
        './ui.css': './ui.css',
        './editor.css': './editor.css',
      },
      types: entryTypes('index'),
      dependencies: deps,
      peerDependencies: { react: '>=18' },
      peerDependenciesMeta: { react: { optional: true } },
      license: 'MIT',
    },
    null,
    2,
  ) + '\n',
)

// The guide, for people and for agents reading node_modules (llms.txt is the same text)
const readme = readFileSync(join(pkgDir, 'README.md'), 'utf8')
writeFileSync(join(dist, 'README.md'), readme)
writeFileSync(join(dist, 'llms.txt'), readme)

// What went in: a report for the size check
const sizes = Object.entries(result.metafile.outputs)
  .filter(([f]) => f.endsWith('.js'))
  .map(([f, o]) => ({ file: relative(dist, f), bytes: o.bytes, entry: o.entryPoint ?? null, inputs: Object.keys(o.inputs) }))
writeFileSync(join(dist, 'build-report.json'), JSON.stringify(sizes, null, 2))
console.log(`@hatch/editor → ${relative(root, dist)}`)
