// Builds the search dialog script for published sites from packages/publish/src/searchSite.ts,
// so sites rank with the same index as the app. Run it after changing searchSite.ts or @hatch/search:
//   node scripts/build-site-search.mjs
// packages/publish/src/search.test.ts fails while the built script is out of date.
import { buildSync } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/publish/src')

/** The script text, as sites get it */
export function buildSiteSearch() {
  const out = buildSync({ entryPoints: [join(dir, 'searchSite.ts')], bundle: true, write: false, format: 'iife', minify: true, target: 'es2020', legalComments: 'none' })
  return out.outputFiles[0].text.trim()
}

export const file = join(dir, 'searchScript.ts')
// A template literal, so nothing in the minified code reads as a placeholder or needs JSON escapes
/** @param {string} js */
const literal = (js) => '`' + js.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'
/** @param {string} js */
export const source = (js) =>
  `// Made by scripts/build-site-search.mjs from searchSite.ts. Don't edit by hand.\n/** The search dialog for published sites */\nexport const SEARCH_JS = ${literal(js)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(file, source(buildSiteSearch()))
  console.log(`Wrote ${file}`)
}
