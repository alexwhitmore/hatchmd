/**
 * Builds Hatch's packages for npm, under the scope in scripts/publish.json
 * (`@hatch/vault` in this repo is published as `<scope>/vault`).
 *
 *   npx tsx scripts/build-packages.ts              build every package into packages/<name>/dist
 *   npx tsx scripts/build-packages.ts --pack DIR   also write an npm tarball of each to DIR
 *   npx tsx scripts/build-packages.ts --publish    also publish each version npm doesn't have yet
 *   npx tsx scripts/build-packages.ts --publish --dry-run
 *
 * Each package becomes plain ESM JavaScript with type declarations, one file
 * per entry in its exports. Its dependencies stay imports: Hatch's own name
 * the scoped package at the same version. @hatch/editor keeps its own build
 * (scripts/build-editor-package.ts), with Hatch's packages inside it.
 * Packages in publish.json's skip list need the app's Vite build, so they
 * stay in the repo. Publishing needs an npm token (NPM_TOKEN, or npm login).
 * Each package also carries docs/llms.txt and its guides, so a coding agent
 * reads docs that match the installed version from node_modules.
 * Guide: docs/npm.md
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const config = JSON.parse(readFileSync(join(root, 'scripts/publish.json'), 'utf8')) as {
  scope: string
  version: string
  repository: string
  skip: Record<string, string>
  /** Guides in docs/ shipped with a package, besides docs/<name>.md */
  docs?: Record<string, string[]>
  /** Published ranges for libraries an app often has already, wider than the repo's own */
  compatible?: Record<string, string>
}
const args = process.argv.slice(2)
const packDir = args.includes('--pack') ? resolve(args[args.indexOf('--pack') + 1] ?? '') : null
const publish = args.includes('--publish')
const dryRun = args.includes('--dry-run')
// A release says what changed: docs/changelog.md needs a heading for this version before anything is published
if (publish && !readFileSync(join(root, 'docs/changelog.md'), 'utf8').includes(`\n## ${config.version} (`)) {
  console.error(`docs/changelog.md has no "## ${config.version} (date)" heading. Move "Unreleased" under it first (see docs/stability.md).`)
  process.exit(1)
}
const only = args.includes('--only') ? new Set((args[args.indexOf('--only') + 1] ?? '').split(',')) : null

type Pkg = {
  name: string
  description?: string
  exports: Record<string, string>
  bin?: Record<string, string>
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, unknown>
  sideEffects?: boolean | string[]
  private?: boolean
}

const scoped = (name: string) => name.replace(/^@hatch\//, `${config.scope}/`)
const dirOf = (name: string) => name.replace(/^@hatch\//, '')
const read = (dir: string) => JSON.parse(readFileSync(join(root, 'packages', dir, 'package.json'), 'utf8')) as Pkg
const own = (p: Pkg) => Object.keys(p.dependencies ?? {}).filter((d) => d.startsWith('@hatch/'))

const all = new Map(
  readdirSync(join(root, 'packages'))
    .filter((d) => existsSync(join(root, 'packages', d, 'package.json')))
    .map((d) => [d, read(d)]),
)

/** A package is published unless it, or something it needs, is on the skip list */
function publishable(dir: string, seen = new Set<string>()): boolean {
  if (dir in config.skip || all.get(dir)?.private) return false
  if (seen.has(dir)) return true
  seen.add(dir)
  return own(all.get(dir)!).every((d) => publishable(dirOf(d), seen))
}

/** Packages in an order where each comes after everything it needs */
const order: string[] = []
const visit = (dir: string) => {
  if (order.includes(dir)) return
  for (const d of own(all.get(dir)!)) visit(dirOf(d))
  order.push(dir)
}
for (const dir of [...all.keys()].sort()) if (publishable(dir)) visit(dir)
const targets = only ? order.filter((d) => only.has(d)) : order

const license = readFileSync(join(root, 'LICENSE'), 'utf8').replace(/^[\s\S]*?(?=MIT License)/, '')
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]))
const isCode = (f: string) => /\.(ts|tsx|js)$/.test(f)
/** './src/acp/node.ts' -> 'acp/node' */
const srcPath = (file: string) => file.replace(/^\.\/src\//, '').replace(/\.(ts|tsx|js)$/, '')

// 1. Type declarations for every package at once, so imports between them resolve
const cache = join(root, 'node_modules/.cache/hatch-packages')
const typesOut = join(cache, 'types')
rmSync(cache, { recursive: true, force: true })
mkdirSync(cache, { recursive: true })
const typeEntries = targets
  .filter((d) => d !== 'editor')
  .flatMap((d) =>
    Object.values(all.get(d)!.exports)
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .map((f) => join(root, 'packages', d, f)),
  )
if (typeEntries.length) {
  writeFileSync(
    join(cache, 'tsconfig.json'),
    JSON.stringify({
      extends: join(root, 'tsconfig.base.json'),
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: join(root, 'packages'), outDir: typesOut, types: ['node', 'vite/client'] },
      files: typeEntries,
    }),
  )
  execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(cache, 'tsconfig.json')], { cwd: root, stdio: 'inherit' })
}

/** Hatch's own names become the scope's. Everything else stays an import */
const renameHatch: Plugin = {
  name: 'rename-hatch',
  setup(b) {
    b.onResolve({ filter: /^@hatch\// }, (a) => ({ path: scoped(a.path), external: true }))
  },
}

/**
 * Point a declaration's imports at published files: `.ts` becomes `.js`, and a
 * path into another package's source becomes that package's `types/` folder.
 */
function fixTypes(file: string, from: string, dir: string): string {
  return readFileSync(file, 'utf8').replace(/(from\s+|import\()(['"])([^'"]+)\2/g, (m, lead: string, q: string, spec: string) => {
    if (spec.startsWith('@hatch/')) return `${lead}${q}${scoped(spec)}${q}`
    if (!spec.startsWith('.')) return m
    const target = resolve(dirname(from), spec)
    const rel = relative(typesOut, target).split(sep)
    const js = (p: string) => p.replace(/\.(d\.ts|ts|tsx|js)$/, '') + '.js'
    if (rel[0] === dir && rel[1] === 'src') return `${lead}${q}${js(spec)}${q}`
    if (rel[1] !== 'src' || !all.has(rel[0]!)) throw new Error(`${relative(root, from)} points outside the packages: ${spec}`)
    const other = rel[0] === 'editor' ? `${config.scope}/editor/types/editor/src/${rel.slice(2).join('/')}` : `${config.scope}/${rel[0]}/types/${rel.slice(2).join('/')}`
    return `${lead}${q}${js(other)}${q}`
  })
}

const depsOf = (p: Pkg) => Object.fromEntries(Object.entries(p.dependencies ?? {}).map(([k, v]) => (v.startsWith('workspace:') ? [scoped(k), `^${config.version}`] : [k, config.compatible?.[k] ?? v])))

const common = (p: Pkg) => ({
  version: config.version,
  description: p.description,
  license: 'MIT',
  type: 'module',
  repository: { type: 'git', url: `git+${config.repository}.git` },
  homepage: config.repository,
  // TanStack Intent finds the agent skill in skills/ by this keyword (agentDocs writes it)
  keywords: ['hatch', 'markdown', 'tanstack-intent'],
})

/** Headings one level down, so they sit under "## README". Code blocks stay as they are */
function demote(md: string): string {
  let fence = false
  return md
    .split('\n')
    .map((line) => {
      if (/^(```|~~~)/.test(line)) fence = !fence
      return !fence && /^#{1,5} /.test(line) ? `#${line}` : line
    })
    .join('\n')
}

/** A guide's first heading, or its file name */
const titleOf = (md: string, file: string) => /^# (.+)$/m.exec(md)?.[1]?.trim() ?? file

/**
 * Relative links in a Markdown file from `fromDir` (relative to the repo):
 * a link to a guide shipped beside it stays relative, anything else points at
 * the repository, so no link in the package leads nowhere.
 */
function linksForPackage(md: string, fromDir: string, shipped: Set<string>): string {
  return md.replace(/(\]\()([^)\s#]+)(#[^)\s]*)?(\s+"[^"]*")?\)/g, (m, open: string, target: string, hash = '', title = '') => {
    // The repository's own link to a guide shipped here reads the copy beside it
    const own = `${config.repository}/blob/main/docs/`
    if (target.startsWith(own) && shipped.has(target.slice(own.length))) return `${open}./${target.slice(own.length)}${hash}${title})`
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return m
    const inRepo = relative(root, resolve(root, fromDir, target))
      .split(sep)
      .join('/')
    if (inRepo.startsWith('docs/') && shipped.has(inRepo.slice(5))) return `${open}./${inRepo.slice(5)}${hash}${title})`
    return `${open}${config.repository}/blob/main/${inRepo}${hash}${title})`
  })
}

/**
 * docs/ in the package: llms.txt (what the package is, its entries, its
 * guides, then its README) and the guides themselves. An agent pointed at
 * node_modules/<package>/docs/llms.txt reads docs for the version installed.
 */
function agentDocs(dir: string, p: Pkg, dist: string) {
  const out = join(dist, 'docs')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const guides = [...new Set([`${dir}.md`, ...(config.docs?.[dir] ?? [])])].filter((f) => existsSync(join(root, 'docs', f)))
  for (const f of config.docs?.[dir] ?? []) if (!existsSync(join(root, 'docs', f))) throw new Error(`publish.json docs for ${dir}: docs/${f} is missing`)
  const shipped = new Set(guides)
  const name = scoped(p.name)
  const lines = [`# ${name}`, '', `> ${p.description ?? ''}`, '', `Version ${config.version}. These docs ship with the package, so they match the version installed.`, '']
  const entries = Object.keys(p.exports).filter((k) => k !== './types/*')
  if (entries.length) {
    lines.push('## Entries', '')
    for (const k of entries) lines.push(`- \`${k === '.' ? name : `${name}/${k.replace(/^\.\//, '')}`}\``)
    lines.push('')
  }
  if (guides.length) {
    lines.push('## Guides', '')
    for (const f of guides) {
      const md = readFileSync(join(root, 'docs', f), 'utf8')
      writeFileSync(join(out, f), linksForPackage(md, 'docs', shipped))
      lines.push(`- [${titleOf(md, f)}](./${f})`)
    }
    lines.push('')
  }
  const readme = join(root, 'packages', dir, 'README.md')
  if (existsSync(readme)) {
    // The README's own title is the package name, already at the top
    const body = readFileSync(readme, 'utf8').replace(/^# .*\n+/, '')
    lines.push('## README', '', demote(linksForPackage(body, `packages/${dir}`, shipped)).trimEnd(), '')
  }
  writeFileSync(join(out, 'llms.txt'), lines.join('\n'))
  agentSkill(dir, p, dist, lines.slice(1).join('\n'))
}

/**
 * skills/<name>/SKILL.md: the same docs as an Agent Skill, so TanStack Intent
 * (`npx @tanstack/intent list`) and agents that read skills from installed
 * packages find it. It is llms.txt with links pointed at docs/
 */
function agentSkill(dir: string, p: Pkg, dist: string, body: string) {
  const out = join(dist, 'skills', dir)
  rmSync(join(dist, 'skills'), { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const name = scoped(p.name)
  const description = `Use when writing code that imports ${name}: ${(p.description ?? '').replace(/\s+/g, ' ').trim()}`.slice(0, 1024)
  const text = body.replace(/\]\(\.\/(?!\.)/g, '](../../docs/')
  writeFileSync(join(out, 'SKILL.md'), `---\nname: ${dir}\ndescription: ${JSON.stringify(description)}\nlicense: MIT\n---\n\n# ${name}\n${text}`)
}

// 2. JavaScript and package.json for each
for (const dir of targets) {
  const p = all.get(dir)!
  const pkgDir = join(root, 'packages', dir)
  const dist = join(pkgDir, 'dist')
  if (dir === 'editor') {
    execFileSync(join(root, 'node_modules/.bin/tsx'), [join(root, 'scripts/build-editor-package.ts')], { cwd: root, stdio: 'inherit' })
    const made = JSON.parse(readFileSync(join(dist, 'package.json'), 'utf8')) as Record<string, unknown> & { exports: Record<string, unknown> }
    delete made.private
    writeFileSync(join(dist, 'package.json'), JSON.stringify({ ...made, name: scoped(p.name), ...common(p), exports: { ...made.exports, './types/*': './types/*' } }, null, 2) + '\n')
  } else {
    rmSync(dist, { recursive: true, force: true })
    mkdirSync(dist, { recursive: true })
    const code = Object.entries(p.exports).filter(([, f]) => isCode(f))
    const bins = Object.entries(p.bin ?? {})
    await build({
      entryPoints: Object.fromEntries([...code.map(([, f]) => [srcPath(f), join(pkgDir, f)]), ...bins.map(([name, f]) => [`bin/${name}`, join(pkgDir, f)])]),
      outdir: dist,
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'neutral',
      target: 'es2022',
      jsx: 'automatic',
      packages: 'external',
      plugins: [renameHatch],
      legalComments: 'none',
      logLevel: 'warning',
    })
    for (const [name] of bins) {
      const file = join(dist, 'bin', `${name}.js`)
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^#!.*\n/, '#!/usr/bin/env node\n'))
    }
    for (const [, f] of Object.entries(p.exports).filter(([, f]) => !isCode(f))) cpSync(join(pkgDir, f), join(dist, srcPath(f)))
    const types = join(typesOut, dir, 'src')
    if (existsSync(types)) {
      for (const file of walk(types).filter((f) => f.endsWith('.d.ts'))) {
        const to = join(dist, 'types', relative(types, file))
        mkdirSync(dirname(to), { recursive: true })
        writeFileSync(to, fixTypes(file, file, dir))
      }
    }
    type Entry = string | { types: string; default: string }
    const entry = (f: string): Entry => {
      if (!isCode(f)) return `./${srcPath(f)}`
      if (f.endsWith('.js')) return `./${srcPath(f)}.js`
      return { types: `./types/${srcPath(f)}.d.ts`, default: `./${srcPath(f)}.js` }
    }
    const exports: Record<string, Entry> = { ...Object.fromEntries(Object.entries(p.exports).map(([k, f]) => [k, entry(f)])), './types/*': './types/*' }
    const main = exports['.']
    const sideEffects = Array.isArray(p.sideEffects) ? p.sideEffects.map((s) => (s.startsWith('./src/') ? `./${srcPath(s)}.js` : s)) : (p.sideEffects ?? false)
    writeFileSync(
      join(dist, 'package.json'),
      JSON.stringify(
        {
          name: scoped(p.name),
          ...common(p),
          sideEffects,
          exports,
          ...(typeof main === 'object' ? { types: main.types } : {}),
          ...(bins.length ? { bin: Object.fromEntries(bins.map(([name]) => [name, `./bin/${name}.js`])) } : {}),
          dependencies: depsOf(p),
          ...(p.peerDependencies ? { peerDependencies: p.peerDependencies } : {}),
          ...(p.peerDependenciesMeta ? { peerDependenciesMeta: p.peerDependenciesMeta } : {}),
        },
        null,
        2,
      ) + '\n',
    )
    const readme = join(pkgDir, 'README.md')
    if (existsSync(readme)) cpSync(readme, join(dist, 'README.md'))
  }
  writeFileSync(join(dist, 'LICENSE'), license)
  agentDocs(dir, p, dist)
}

// 3. Tarballs, or the registry
const npm = (cwd: string, a: string[]) => execFileSync('npm', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
if (packDir) mkdirSync(packDir, { recursive: true })
for (const dir of targets) {
  const dist = join(root, 'packages', dir, 'dist')
  const name = scoped(all.get(dir)!.name)
  if (packDir) npm(dist, ['pack', '--pack-destination', packDir, '--silent'])
  if (publish) {
    let have = ''
    try {
      have = npm(dist, ['view', `${name}@${config.version}`, 'version']).trim()
    } catch {
      // Not on npm yet
    }
    if (have) console.log(`${name}@${config.version} is already on npm`)
    else npm(dist, ['publish', '--access', 'public', ...(dryRun ? ['--dry-run'] : [])])
  }
}
console.log(`Built ${targets.length} packages as ${config.scope}/*@${config.version}: ${targets.join(', ')}`)
