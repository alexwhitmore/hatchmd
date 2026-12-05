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
 * Guide: docs/npm.md
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const config = JSON.parse(readFileSync(join(root, 'scripts/publish.json'), 'utf8')) as { scope: string; version: string; repository: string; skip: Record<string, string> }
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

const depsOf = (p: Pkg) => Object.fromEntries(Object.entries(p.dependencies ?? {}).map(([k, v]) => (v.startsWith('workspace:') ? [scoped(k), `^${config.version}`] : [k, v])))

const common = (p: Pkg) => ({
  version: config.version,
  description: p.description,
  license: 'MIT',
  type: 'module',
  repository: { type: 'git', url: `git+${config.repository}.git` },
  homepage: config.repository,
})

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
