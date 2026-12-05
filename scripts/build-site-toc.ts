// Builds the "On this page" script for docs sites from packages/publish/src/tocSite.ts,
// so sites mark the current heading with the same rules as the app (@hatch/toc).
// Run it after changing tocSite.ts or @hatch/toc:
//   npx tsx scripts/build-site-toc.ts
// packages/publish/src/toc.test.ts fails while the built script is out of date.
import { buildSync } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/publish/src')

/** The script text, as sites get it */
export function buildSiteToc(): string {
  const out = buildSync({ entryPoints: [join(dir, 'tocSite.ts')], bundle: true, write: false, format: 'iife', minify: true, target: 'es2020', legalComments: 'none' })
  return out.outputFiles[0]!.text.trim()
}

export const file = join(dir, 'tocScript.ts')
// A template literal, so nothing in the minified code reads as a placeholder or needs JSON escapes
const literal = (js: string) => '`' + js.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'
export const source = (js: string) =>
  `// Made by scripts/build-site-toc.ts from tocSite.ts. Don't edit by hand.\n/** "On this page" for sites: marks the heading you're reading */\nexport const TOC_JS = ${literal(js)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(file, source(buildSiteToc()))
  console.log(`Wrote ${file}`)
}
