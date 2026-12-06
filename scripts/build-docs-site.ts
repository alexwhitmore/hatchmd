#!/usr/bin/env -S npx tsx
// Builds Hatch's own docs site from docs/, with Hatch.
//   npx tsx scripts/build-docs-site.ts [--out docs-site] [--vault dir] [--preview]
// The sidebar, the landing page and the site's settings are in docs/site/nav.json.
// --vault keeps the vault it builds from (a temporary folder otherwise), --preview
// serves it on localhost and rebuilds the site when the vault changes.
// Deploy the folder to Cloudflare Pages with: npx wrangler@4 pages deploy <out> --project-name hatch-docs
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
const run = args.includes('--preview')
  ? ['tsx', cli, 'preview', vault, ...(flag('--port') ? ['--port', flag('--port')!] : [])]
  : // Web Analytics is on for the hatch-docs Pages project: its beacon needs to get through the site's CSP
    ['tsx', cli, 'build', vault, '--out', resolve(flag('--out') ?? join(root, 'docs-site')), '--cloudflare-analytics']
const done = spawnSync('npx', run, { stdio: 'inherit', cwd: root })
if (!flag('--vault') && !run.includes('preview')) rmSync(vault, { recursive: true, force: true })
process.exit(done.status ?? 1)
