#!/usr/bin/env -S npx tsx
// hatch-migrate: move a docs site (Mintlify, Fumadocs, Docusaurus, Starlight, VitePress, Nextra, Supabase-style MDX)
// into a Hatch vault in one step. Usage: hatch-migrate <source folder or .zip> <vault folder> [--folder Name] [--site out-dir]
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { Vault } from '@hatch/vault'
import { NodeFileSystem } from '@hatch/vault/node'
import { migrateDocs } from './migrate.ts'
import { fillTypeTables } from './typeTables.ts'
import { fetchApiSpecs } from './apiSpecs.ts'

const args = process.argv.slice(2)
const flag = (name: string) => ((i) => (i >= 0 ? args[i + 1] : undefined))(args.indexOf(name))
const [src, vaultDir] = args.filter((a, i) => !a.startsWith('--') && !['--folder', '--site'].includes(args[i - 1] ?? ''))
if (!src || !vaultDir) {
  console.error('Usage: hatch-migrate <source folder or .zip> <vault folder> [--folder Name] [--site out-dir]')
  process.exit(1)
}

// Build output, dependencies and version control aren't the docs. Files past 25 MB are left behind
const SKIP = /^(node_modules|\.git|\.next|\.docusaurus|\.vercel|\.source|\.turbo|dist|build|out|coverage)$/
const MAX = 25 * 1024 * 1024
const files: { path: string; data: Uint8Array }[] = []
const root = resolve(src)
// A zip is unpacked by the import itself
if (statSync(root).isFile()) files.push({ path: basename(root), data: new Uint8Array(readFileSync(root)) })
else {
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.test(name)) continue
      const p = join(dir, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else if (st.size <= MAX) files.push({ path: relative(root, p).split('\\').join('/'), data: new Uint8Array(readFileSync(p)) })
    }
  }
  walk(root)
  // Fumadocs prop tables come from the site's TypeScript, so they're made now, while its code is at hand
  const t = await fillTypeTables(root, files)
  if (t.filled || t.failed) console.log(`Prop tables: ${t.filled} filled${t.failed ? `, ${t.failed} left out (install the site's packages to fill them)` : ''}`)
  // API pages whose spec the site fetches when it builds
  if (await fetchApiSpecs(files)) console.log('Fetched the OpenAPI spec the site builds its API pages from')
}

// A new vault folder is made
mkdirSync(resolve(vaultDir), { recursive: true })
const vault = await Vault.open(new NodeFileSystem(resolve(vaultDir)))
const m = await migrateDocs(vault, files, { folder: flag('--folder') })
await vault.fs.writeText('.hatch/migration-report.md', m.report)
const out = flag('--site')
if (out && m.site) {
  for (const [p, data] of m.site.files) {
    const to = join(resolve(out), p)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, data)
  }
}
console.log(m.report)
console.error(`\nReport saved to ${join(vaultDir, '.hatch/migration-report.md')}${out && m.site ? `. Site written to ${out}` : ''}`)
