/**
 * The public API of every package published to npm, written down so a change
 * to it shows in review:
 *
 *   npx tsx scripts/api-report.ts           # rewrite packages/<name>/api.md
 *   npx tsx scripts/api-report.ts --check   # fail if any api.md is out of date
 *
 * For each entry in a package's `exports` it lists what the entry exports and
 * its type: functions with their signatures, interfaces and classes with their
 * public members. Packages scripts/publish.json leaves out, and private ones,
 * have no report.
 *
 * A changed api.md in a pull request is a changed public API. docs/stability.md
 * says what a patch or a minor may change; add a line to docs/changelog.md.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const root = new URL('../', import.meta.url).pathname
const check = process.argv.includes('--check')
const { skip } = JSON.parse(readFileSync(join(root, 'scripts/publish.json'), 'utf8')) as { skip: Record<string, string> }

interface Pkg {
  name: string
  private?: boolean
  exports?: Record<string, string>
  dependencies?: Record<string, string>
}
const pkgs = new Map(
  readdirSync(join(root, 'packages'))
    .filter((d) => existsSync(join(root, 'packages', d, 'package.json')))
    .map((d) => [d, JSON.parse(readFileSync(join(root, 'packages', d, 'package.json'), 'utf8')) as Pkg]),
)

/** Published unless it, or a Hatch package it needs, is skipped or private (as scripts/build-packages.ts decides) */
const published = (dir: string, seen = new Set<string>()): boolean => {
  const pkg = pkgs.get(dir)
  if (!pkg || dir in skip || pkg.private) return false
  if (seen.has(dir)) return true
  seen.add(dir)
  return Object.keys(pkg.dependencies ?? {})
    .filter((d) => d.startsWith('@hatch/'))
    .every((d) => published(d.slice('@hatch/'.length), seen))
}
const dirs = [...pkgs.keys()].filter((d) => published(d)).toSorted()

/** `[entry, file]` for each code entry of a package, like `['./react', 'packages/editor/src/react.tsx']` */
const entries = (dir: string) =>
  Object.entries(pkgs.get(dir)!.exports ?? {})
    .filter(([, file]) => /\.tsx?$/.test(file))
    .map(([entry, file]) => [entry, join(root, 'packages', dir, file)] as const)
    .toSorted(([a], [b]) => a.localeCompare(b))

const program = ts.createProgram(
  dirs.flatMap((d) => entries(d).map(([, file]) => file)),
  {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noUncheckedIndexedAccess: true,
    skipLibCheck: true,
    noEmit: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    types: ['node', 'vite/client'],
  },
)
const checker = program.getTypeChecker()
const flags: ts.TypeFormatFlags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseFullyQualifiedType | ts.TypeFormatFlags.WriteArrowStyleSignature
/** Types print as code, without the absolute paths of the machine that ran this */
const text = (type: ts.Type, at?: ts.Node) => clean(checker.typeToString(type, at, flags))
/** Hatch's own types as `package/file:Name`, others' as `package:Name`, and long string constants (CSS, scripts, SVG) as `string` */
const clean = (printed: string) =>
  printed
    .replace(/import\("[^"]*\/packages\/([\w-]+)\/src\/([^"]+)"\)\./g, '$1/$2:')
    .replace(/import\("[^"]*node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:@types\/)?((?:@[^/"]+\/)?[^/"]+)[^"]*"\)\./g, '$1:')
    .replace(/"(?:[^"\\]|\\.){60,}"/g, 'string')

const member = (symbol: ts.Symbol, at: ts.Node) => {
  const decl = symbol.valueDeclaration ?? symbol.declarations?.[0]
  const modifiers = decl && ts.canHaveModifiers(decl) ? (ts.getModifiers(decl) ?? []) : []
  if (modifiers.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword) || symbol.name.startsWith('#')) return null
  const optional = symbol.flags & ts.SymbolFlags.Optional ? '?' : ''
  const readonly = modifiers.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword) ? 'readonly ' : ''
  return `  ${readonly}${symbol.name}${optional}: ${text(checker.getTypeOfSymbolAtLocation(symbol, at), at)}`
}

/** One export as its kind, name and type, members on their own lines */
const describe = (exported: ts.Symbol, at: ts.Node): string => {
  const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
  const name = exported.name
  const deprecated = ts.getJSDocTags(symbol.declarations?.[0] ?? at).some((t) => t.tagName.text === 'deprecated') ? ' (deprecated)' : ''
  const experimental = ts.getJSDocTags(symbol.declarations?.[0] ?? at).some((t) => t.tagName.text === 'experimental') ? ' (experimental)' : ''
  const tags = deprecated + experimental
  const lines: string[] = []
  if (symbol.flags & ts.SymbolFlags.Class) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, at)
    const ctor = type.getConstructSignatures().map((s) => `  new${clean(checker.signatureToString(s, at, flags))}`)
    const members = checker
      .getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol))
      .map((m) => member(m, at))
      .filter((m) => m !== null)
    const statics = checker
      .getPropertiesOfType(type)
      .filter((m) => m.name !== 'prototype')
      .map((m) => member(m, at))
      .filter((m) => m !== null)
      .map((m) => m.replace(/^ {2}/, '  static '))
    lines.push(`class ${name}${tags}`, ...ctor, ...statics, ...members)
  } else if (symbol.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable | ts.SymbolFlags.Enum)) {
    lines.push(`${symbol.flags & ts.SymbolFlags.Function ? 'function' : 'const'} ${name}${tags}: ${text(checker.getTypeOfSymbolAtLocation(symbol, at), at)}`)
  }
  if (symbol.flags & ts.SymbolFlags.Interface) {
    const type = checker.getDeclaredTypeOfSymbol(symbol)
    const members = checker
      .getPropertiesOfType(type)
      .map((m) => member(m, at))
      .filter((m) => m !== null)
    const calls = type.getCallSignatures().map((s) => `  ${clean(checker.signatureToString(s, at, flags))}`)
    lines.push(`interface ${name}${tags}`, ...calls, ...members)
  } else if (symbol.flags & ts.SymbolFlags.TypeAlias) {
    lines.push(`type ${name}${tags} = ${text(checker.getDeclaredTypeOfSymbol(symbol), at).replace(new RegExp(`^${name}$`), '(itself)')}`)
  }
  if (!lines.length) lines.push(`${ts.SymbolFlags[symbol.flags] ?? 'export'} ${name}${tags}`)
  return lines.join('\n')
}

const report = (dir: string) => {
  const out = [
    `# ${pkgs.get(dir)!.name.replace(/^@hatch\//, '@hatchmd/')} public API`,
    '',
    "Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.",
  ]
  for (const [entry, file] of entries(dir)) {
    const source = program.getSourceFile(file)
    const mod = source && checker.getSymbolAtLocation(source)
    const exports = mod ? checker.getExportsOfModule(mod).toSorted((a, b) => a.name.localeCompare(b.name)) : []
    out.push('', `## ${entry === '.' ? pkgs.get(dir)!.name.replace(/^@hatch\//, '@hatchmd/') : entry}`, '', '```ts', ...exports.map((e) => describe(e, source!)), '```')
  }
  return out.join('\n') + '\n'
}

const stale: string[] = []
for (const dir of dirs) {
  const file = join(root, 'packages', dir, 'api.md')
  const next = report(dir)
  const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (next === current) continue
  if (check) stale.push(`packages/${dir}/api.md`)
  else writeFileSync(file, next)
}
if (check && stale.length) {
  console.error(
    `api-report: the public API changed in ${stale.join(', ')}.\nRun npx tsx scripts/api-report.ts, commit the reports, and add the change to docs/changelog.md (docs/stability.md says what a patch or a minor may change).`,
  )
  process.exit(1)
}
console.log(check ? `api-report: ${dirs.length} packages match their api.md` : `api-report: wrote api.md for ${dirs.length} packages`)
