// Builds the video player script for published sites from packages/blocks/src/video.ts,
// so sites and notes run the same player. Run it after changing video.ts:
//   node scripts/build-video-js.mjs
// packages/blocks/src/video.test.ts fails while the built script is out of date.
import { buildSync } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '../packages/blocks/src')

/** The script text, as sites get it */
export function buildVideoJs() {
  const out = buildSync({ entryPoints: [join(dir, 'videoSite.ts')], bundle: true, write: false, format: 'iife', minify: true, target: 'es2020', legalComments: 'none' })
  return out.outputFiles[0].text.trim()
}

export const file = join(dir, 'videoScript.ts')
// A template literal, so nothing in the minified code reads as a placeholder or needs JSON escapes
/** @param {string} js */
const literal = (js) => '`' + js.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`'
/** @param {string} js */
export const source = (js) => `// Made by scripts/build-video-js.mjs from video.ts. Don't edit by hand.\n/** The video player for published sites */\nexport const VIDEO_JS = ${literal(js)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(file, source(buildVideoJs()))
  console.log(`Wrote ${file}`)
}
