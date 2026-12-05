// Dead code: files nothing imports, exports nobody uses and dependencies no
// code needs, found by knip (knip.json lists the entry points). It looks at
// the whole repo, so it runs on full lint runs only, not on single files.
//
// An unused export that the file itself uses only needs its `export` dropped.
// `npx knip --fix --fix-type exports,types` does that for all of them. Then
// delete what lint reports as unused.
import { execFileSync } from 'node:child_process'

/** knip's issue lists, and how each reads in lint output */
const KINDS = {
  files: 'Nothing imports this file. Delete it, or add it to knip.json if something runs it directly.',
  dependencies: 'Listed in package.json but no code here uses it. Remove it.',
  devDependencies: 'Listed in package.json but no code here uses it. Remove it.',
  unlisted: 'Used here but missing from package.json. Add it.',
  unresolved: "An import that doesn't resolve.",
  exports: 'Exported but nothing outside this file uses it. Drop `export`, or delete it if this file does not use it either.',
  types: 'Exported type that nothing outside this file uses. Drop `export`, or delete it.',
  enumMembers: 'Enum member nothing uses.',
  duplicates: 'Exported twice under different names. Keep one.',
  binaries: 'Runs a binary no package.json provides.',
}

/** @typedef {{ name: string, line?: number, col?: number }} Item */
/** @typedef {{ file: string } & Partial<Record<keyof typeof KINDS, Array<Item | Item[]>>>} Issue */

export function deadCodeDiagnostics() {
  /** @type {string} */
  let raw
  try {
    raw = execFileSync('node_modules/.bin/knip', ['--no-progress', '--reporter', 'json', '--no-config-hints'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  } catch (error) {
    // knip exits 1 when it finds something. The report is still on stdout
    const stdout = /** @type {{ stdout?: string }} */ (error).stdout
    if (!stdout) throw error
    raw = stdout
  }
  const report = /** @type {{ issues: Issue[] }} */ (JSON.parse(raw))
  const out = []
  for (const issue of report.issues) {
    for (const [kind, message] of /** @type {[keyof typeof KINDS, string][]} */ (Object.entries(KINDS))) {
      for (const item of issue[kind] ?? []) {
        const name = Array.isArray(item) ? item.map((i) => i.name).join(', ') : item.name
        out.push({
          code: `knip(${kind})`,
          message: kind === 'files' ? message : `${name}: ${message}`,
          severity: 'error',
          filename: issue.file,
          line: (Array.isArray(item) ? item[0]?.line : item.line) ?? 1,
          column: (Array.isArray(item) ? item[0]?.col : item.col) ?? 1,
        })
      }
    }
  }
  return out
}
