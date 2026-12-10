import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * Keeps the public API documented. Every symbol exported from the entry point of a
 * public package must have a TSDoc comment, so editor hovers and AI agents always
 * have something to read.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const packages = ['plugin-api', 'blocks', 'editor', 'theme', 'ui-dom', 'icons']

function entryOf(pkg: string): string {
  const json = JSON.parse(readFileSync(resolve(root, 'packages', pkg, 'package.json'), 'utf8'))
  const entry = typeof json.exports === 'string' ? json.exports : json.exports['.']
  return resolve(root, 'packages', pkg, entry)
}

function undocumentedExports(): string[] {
  const entries = packages.map(entryOf)
  const program = ts.createProgram(entries, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    jsx: ts.JsxEmit.ReactJSX,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  })
  const checker = program.getTypeChecker()
  const missing: string[] = []
  packages.forEach((pkg, i) => {
    const file = program.getSourceFile(entries[i]!)
    const mod = file && checker.getSymbolAtLocation(file)
    if (!mod) {
      missing.push(`${pkg}: could not load entry point`)
      return
    }
    for (const exported of checker.getExportsOfModule(mod)) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
      const decls = symbol.declarations ?? []
      // Declarations from dependencies are documented in their own package
      if (decls.every((d) => d.getSourceFile().fileName.includes('/node_modules/'))) continue
      if (ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim() === '') {
        const where = decls[0]!.getSourceFile().fileName.replace(root + '/', '')
        missing.push(`${pkg}: ${exported.name} (${where})`)
      }
    }
  })
  return missing
}

describe('public API docs', () => {
  it('documents every export of the public entry points', () => {
    expect(undocumentedExports(), 'exports without a TSDoc comment').toEqual([])
  })

  it('has the plugin API reference on the docs site up to date', async () => {
    const { pluginReference, REFERENCE } = await import('../../../scripts/build-plugin-reference.ts')
    expect(readFileSync(REFERENCE, 'utf8'), 'docs/plugin-api.md is out of date. Run: npx tsx scripts/build-plugin-reference.ts').toBe(pluginReference())
  })

  it('shows the complete plugin in the guide exactly as it is in examples/plugins/pipeline', () => {
    const guide = readFileSync(resolve(root, 'docs/plugins.md'), 'utf8')
    for (const f of ['main.js', 'manifest.json']) {
      const file = readFileSync(resolve(root, 'examples/plugins/pipeline', f), 'utf8').trim()
      expect(guide.includes(`\n${file}\n\`\`\``), `docs/plugins.md, "A complete plugin": paste examples/plugins/pipeline/${f} again`).toBe(true)
    }
  })
})
