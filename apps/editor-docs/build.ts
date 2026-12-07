#!/usr/bin/env -S npx tsx
// Builds the @hatchmd/editor docs site with Hatch's docs kit.
//   npx tsx apps/editor-docs/build.ts [--out apps/editor-docs/site] [--vault dir] [--preview] [--no-package]
//
// 1. Builds the editor package (packages/editor/dist), unless --no-package.
// 2. Bundles the live examples in src/ against that build, the same files people install.
// 3. Copies vault/ to a temporary vault (or --vault), puts the examples in its demos folder
//    and the latest benchmark table from bench/editors/RESULTS.md in the benchmark page.
// 4. Builds the site with hatch-site, or serves it with --preview.
//
// Deploy: npx wrangler@4 pages deploy apps/editor-docs/site --project-name hatch-editor-docs --branch main
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const args = process.argv.slice(2)
const flag = (name: string) => ((i) => (i >= 0 ? args[i + 1] : undefined))(args.indexOf(name))
const FOLDER = 'Editor docs'

const dist = join(root, 'packages/editor/dist')
if (!args.includes('--no-package') || !existsSync(join(dist, 'index.js'))) {
  const done = spawnSync('npx', ['tsx', join(root, 'scripts/build-editor-package.ts')], { stdio: 'inherit', cwd: root })
  if (done.status) process.exit(done.status)
}

const vault = flag('--vault') ? resolve(flag('--vault')!) : mkdtempSync(join(tmpdir(), 'hatch-editor-docs-'))
rmSync(join(vault, FOLDER), { recursive: true, force: true })
cpSync(join(here, 'vault'), vault, { recursive: true })

// -- the live examples, as the package's users would build them -------------
const demos = join(vault, FOLDER, 'demos')
mkdirSync(demos, { recursive: true })
const entry = (sub: string) => join(dist, sub)
await build({
  entryPoints: readdirSync(join(here, 'src'))
    .filter((f) => /\.tsx?$/.test(f) && !['source.ts', 'samples.ts'].includes(f))
    .map((f) => join(here, 'src', f)),
  outdir: demos,
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: true,
  target: 'es2022',
  jsx: 'automatic',
  chunkNames: 'chunks/[name]-[hash]',
  // KaTeX's stylesheet comes in through the editor (one .css beside each entry). Every browser
  // the editor supports reads woff2, so the older font files stay out
  loader: { '.woff2': 'file', '.woff': 'empty', '.ttf': 'empty' },
  assetNames: 'chunks/[name]-[hash]',
  alias: {
    '@hatchmd/editor/element': entry('element.js'),
    '@hatchmd/editor/react': entry('react.js'),
    '@hatchmd/editor': entry('index.js'),
  },
  // Third-party packages resolve from the editor's own dependencies, then this app's
  nodePaths: [join(root, 'packages/editor/node_modules'), join(here, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
  // esbuild's own chunk imports, which have no side effects
  logOverride: { 'ignored-bare-import': 'silent' },
})
for (const f of readdirSync(join(here, 'src/pages'))) cpSync(join(here, 'src/pages', f), join(demos, f))
cpSync(join(dist, 'style.css'), join(demos, 'style.css'))

// -- the benchmark table, from the latest run --------------------------------
const results = readFileSync(join(root, 'bench/editors/RESULTS.md'), 'utf8')
const table = results
  .slice(results.indexOf('\n|') + 1)
  .trim()
  // Names as the editors write them, and numbers that never break from their unit
  .replace(/^\| \| hatch \| tiptap \| lexical \|$/m, '| | Hatch | Tiptap | Lexical |')
  .replace(/(\d) (KB|MB|ms)\b/g, '$1\u00a0$2')
  // Shorter row names, so the four columns fit a phone
  .replace('Files that come back byte for byte when only opened (of 100)', 'Unchanged after open and save (of 100)')
  .replace('Lines changed by only opening, median per file', 'Lines changed by open and save, median')
  .replace('Files where a one-word edit changes only that line', 'One-word edit changes only its line')
  .replace('Other lines a one-word edit rewrites, median', 'Other lines it changes, median')
  .replace(/none \(bring your own\)/g, 'none')
  .replace('Main-thread work per key in it', 'Work per key typed in it')
const about = /^\d{4}-\d{2}-\d{2}\..*$/m.exec(results)?.[0] ?? ''
const benchPage = readdirSync(join(vault, FOLDER), { recursive: true, encoding: 'utf8' }).find((p) => p.endsWith('Benchmark.md'))
if (!benchPage) throw new Error('The vault has no Benchmark.md page')
const benchPath = join(vault, FOLDER, benchPage)
const page = readFileSync(benchPath, 'utf8')
if (!page.includes('<!-- results -->') || !page.includes('<!-- machine -->')) throw new Error(`${benchPage} needs <!-- results --> and <!-- machine --> where the table and the machine go`)
writeFileSync(benchPath, page.replace('<!-- results -->', table).replace('<!-- machine -->', about))

console.log(`Wrote the vault at ${vault}`)

const cli = join(root, 'packages/publish/src/site-cli.ts')
const out = resolve(flag('--out') ?? join(here, 'site'))
const run = args.includes('--preview') ? ['tsx', cli, 'preview', vault, ...(flag('--port') ? ['--port', flag('--port')!] : [])] : ['tsx', cli, 'build', vault, '--out', out, '--cloudflare-analytics']
const done = spawnSync('npx', run, { stdio: 'inherit', cwd: root })
if (!flag('--vault') && !run.includes('preview')) rmSync(vault, { recursive: true, force: true })
process.exit(done.status ?? 1)
