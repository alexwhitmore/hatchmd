#!/usr/bin/env -S npx tsx
// Builds Hatch's own docs site from docs/, with Hatch.
//   npx tsx scripts/build-docs-site.ts [--out docs-site] [--vault dir] [--preview]
// The sidebar, the landing page and the site's settings are in docs/site/nav.json.
// --vault keeps the vault it builds from (a temporary folder otherwise), --preview
// serves it on localhost and rebuilds the site when the vault changes.
// The editor's docs (apps/editor-docs) are built into <out>/editor/, so a deploy of the
// folder keeps them: --no-editor leaves them out.
// Deploy the folder to Cloudflare Pages with: npx wrangler@4 pages deploy <out> --project-name hatch-docs
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDocsVault, unlisted } from './docs-site/vault.ts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name: string) => ((i) => (i >= 0 ? args[i + 1] : undefined))(args.indexOf(name))

const { files, problems } = buildDocsVault(root)
for (const f of unlisted(root)) problems.push(`docs/${f} isn't in docs/site/nav.json. Add it to a section, or to "internal" if it's for people working on Hatch.`)
if (problems.length) {
  console.error(`The docs site has ${problems.length} problem${problems.length > 1 ? 's' : ''}:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}

const vault = flag('--vault') ? resolve(flag('--vault')!) : mkdtempSync(join(tmpdir(), 'hatch-docs-'))
// Only the docs folder is replaced, so a kept vault can hold other notes
const folder = [...files.keys()].find((p) => p.endsWith('/index.md'))!.split('/')[0]!
rmSync(join(vault, folder), { recursive: true, force: true })
for (const [path, data] of files) {
  mkdirSync(dirname(join(vault, path)), { recursive: true })
  writeFileSync(join(vault, path), data)
}
console.log(`Wrote ${files.size} files to the vault at ${vault}`)

const cli = join(root, 'packages/publish/src/site-cli.ts')
const out = resolve(flag('--out') ?? join(root, 'docs-site'))
const run = args.includes('--preview')
  ? ['tsx', cli, 'preview', vault, ...(flag('--port') ? ['--port', flag('--port')!] : [])]
  : // Web Analytics is on for the hatch-docs Pages project: its beacon needs to get through the site's CSP
    ['tsx', cli, 'build', vault, '--out', out, '--cloudflare-analytics']
const done = spawnSync('npx', run, { stdio: 'inherit', cwd: root })
if (!flag('--vault') && !run.includes('preview')) rmSync(vault, { recursive: true, force: true })
if (done.status !== 0 || run.includes('preview') || args.includes('--no-editor')) process.exit(done.status ?? 1)

// Pages reads one _headers file at the root: the editor site's own rules move there under
// /editor/, all but its "/*" block, which the docs site already has
const editor = join(out, 'editor')
const built = spawnSync('npx', ['tsx', join(root, 'apps/editor-docs/build.ts'), '--out', editor], { stdio: 'inherit', cwd: root })
if (built.status !== 0) process.exit(built.status ?? 1)
const blocks = readFileSync(join(editor, '_headers'), 'utf8')
  .trim()
  .split(/\n\s*\n/)
appendFileSync(
  join(out, '_headers'),
  `\n${blocks
    .filter((b) => !b.startsWith('/*'))
    .map((b) => `/editor${b}`)
    .join('\n\n')}\n`,
)
rmSync(join(editor, '_headers'))

// Demo frames run sandboxed, and Safari loads nothing in one whose policy only says 'self':
// the editor's live demo was a blank box on iPhones. Every frames rule must name the origin
const nav = JSON.parse(readFileSync(join(root, 'docs/site/nav.json'), 'utf8')) as { site: { url: string } }
const origin = new URL(nav.site.url).origin
const frameRules = readFileSync(join(out, '_headers'), 'utf8')
  .split(/\n\s*\n/)
  .filter((b) => /^\S*\/frames\//.test(b))
const unnamed = frameRules.filter((b) => !b.includes(`script-src 'self' ${origin}`))
if (!frameRules.some((b) => b.startsWith('/editor/frames/*'))) {
  console.error("The editor's demos lost their /editor/frames/* rule in _headers, so they'd be refused or blank.")
  process.exit(1)
}
if (unnamed.length) {
  console.error(`Demo frames that would be blank in Safari (no ${origin} in their policy):\n${unnamed.map((b) => `  ${b.split('\n')[0]}`).join('\n')}`)
  process.exit(1)
}

// Which commit this build is, so scripts/deployed.ts can tell a deploy that fell behind main
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim()
const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout.trim() !== ''
writeFileSync(join(out, 'build.json'), JSON.stringify({ commit, dirty, built: new Date().toISOString() }) + '\n')
