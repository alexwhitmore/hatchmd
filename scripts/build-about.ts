/**
 * Builds what AI tools read about Hatch from docs/capabilities.md:
 * packages/about/src/capabilities.gen.ts (for the MCP server and the chat)
 * and apps/web/public/capabilities.md (linked from the app's llms.txt).
 *
 * Run after changing docs/capabilities.md: npx tsx scripts/build-about.ts
 * packages/about/src/about.test.ts fails while either file is out of date.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')

export const ABOUT_SOURCE = join(ROOT, 'docs/capabilities.md')
export const ABOUT_MODULE = join(ROOT, 'packages/about/src/capabilities.gen.ts')
export const ABOUT_PUBLIC = join(ROOT, 'apps/web/public/capabilities.md')

/** The generated module for a capabilities page */
export const aboutModule = (md: string) =>
  `// Built from docs/capabilities.md by scripts/build-about.ts. Edit that page, then run the script.\nexport const CAPABILITIES_MD =\n  ${JSON.stringify(md)}\n`

/** The public copy: the same page, with guide links that work from the app's address */
export const aboutPublic = (md: string) => md.replace(/\]\((?!https?:)([^)]+)\)/g, '](https://github.com/alexwhitmore/hatchmd/blob/main/docs/$1)')

if (import.meta.main) {
  const md = readFileSync(ABOUT_SOURCE, 'utf8')
  writeFileSync(ABOUT_MODULE, aboutModule(md))
  writeFileSync(ABOUT_PUBLIC, aboutPublic(md))
  console.log('Wrote packages/about/src/capabilities.gen.ts and apps/web/public/capabilities.md')
}
