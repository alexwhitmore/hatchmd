// Builds the worker part that keeps live components current on Cloudflare Pages,
// from packages/publish/src/liveWorker.ts and the custom components code in @hatch/blocks.
// Run it after changing either:
//   npx tsx scripts/build-site-live.ts
// packages/publish/src/liveSite.test.ts fails while the built script is out of date.
import { buildSync } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/publish/src')

/** The script text: it sets HatchLive (refresh, worker) for the site's _worker.js */
export function buildSiteLive(): string {
  const out = buildSync({
    entryPoints: [join(dir, 'liveWorker.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'HatchLive',
    minify: true,
    target: 'es2022',
    platform: 'neutral',
    legalComments: 'none',
  })
  return out.outputFiles[0]!.text.trim()
}

export const file = join(dir, 'liveScript.ts')
// A template literal, so nothing in the minified code reads as a placeholder or needs JSON escapes
const literal = (js: string) => '`' + js.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'
export const source = (js: string) =>
  `// Made by scripts/build-site-live.ts from liveWorker.ts. Don't edit by hand.\n/** Live components for a site's Cloudflare Pages worker: sets HatchLive */\nexport const LIVE_WORKER_JS = ${literal(js)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(file, source(buildSiteLive()))
  console.log(`Wrote ${file}`)
}
