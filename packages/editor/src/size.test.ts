import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

/**
 * What an app downloads for the editor, bundled from source the way an app's bundler
 * would (ProseMirror included, lazy chunks like KaTeX and the video player left out).
 * About 3% over the size on 2026-12-06: lower these when the editor gets smaller.
 * full grew 1.4 KB on 2026-12-08 for chart axis labels that fit (blocks' axisLabels.ts).
 * full grew 1.5 KB on 2026-12-10 for the format bar on a phone's keyboard (keyboardBar.ts).
 * core, lean and full grew 1.8 KB on 2026-12-10 for bold, italic and links that write the way
 * every Markdown reader reads them back (markdown's inlineWrite.ts).
 * core, lean and full grew 0.3 KB on 2026-12-10 for links a finger taps open and long-presses to edit (touchLinks.ts).
 * core and lean grew 0.4 KB on 2026-12-10 for a press below the last block starting a new line (lineBelow.ts).
 * core, lean and full grew 0.4 KB on 2026-12-10 for page rows a finger taps open, Enter after a picked link and
 * leaving a code block from a phone (lineBelow.ts, core.ts).
 * full grew 3.4 KB on 2026-12-12 for the sketch block (reading one for problem marks, its styles and the stand-in it
 * shows for a moment). Drawing it and its handwriting (about 13 KB) load on their own, only when a note has a sketch.
 * full grew 16 bytes on 2026-12-12 for YAML that reads `[it's]` and keeps whole numbers past 2^53 (packages/yaml).
 * full grew 0.6 KB on 2026-12-13 for readable colors found in OKLCH, so a tag or link keeps its hue (theme's color.ts).
 * full shrank 4.4 KB on 2026-12-22: constants made by a call are marked @__PURE__, so a bundler drops the unused ones.
 * The bench in bench/editors compares the built package with Tiptap and Lexical.
 */
const BUDGET = { core: 148_300, lean: 155_800, full: 212_000 }
const ENTRIES = {
  core: `import { createEditor } from './index.ts'\ncreateEditor({ mount: document.body, content: '' })`,
  lean: `import { createEditor, RichRender, slashExtension } from './index.ts'\ncreateEditor({ mount: document.body, content: '', extensions: [RichRender, slashExtension()] })`,
  full: `import { createEditor, hatchKit } from './index.ts'\ncreateEditor({ mount: document.body, content: '', extensions: hatchKit() })`,
}

async function firstLoad(code: string): Promise<number> {
  const r = await build({
    stdin: { contents: code, resolveDir: import.meta.dirname, loader: 'ts' },
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    splitting: true,
    outdir: '/size',
    target: 'es2022',
    external: ['katex', 'katex/*', 'mermaid', '@mermaid-js/plugin-math'],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  })
  // The entry and the chunks it imports up front
  const files = new Map(r.outputFiles.map((f) => [f.path.split('/').pop()!, f.contents]))
  const seen = new Set(['stdin.js'])
  for (const f of seen) {
    const text = new TextDecoder().decode(files.get(f))
    for (const m of text.matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) seen.add(m[1]!)
  }
  return [...seen].reduce((n, f) => n + gzipSync(files.get(f)!, { level: 9 }).length, 0)
}

describe('editor size', () => {
  it.each(Object.keys(ENTRIES) as (keyof typeof ENTRIES)[])('%s stays inside its budget', async (name) => {
    const size = await firstLoad(ENTRIES[name])
    process.stderr.write(`${name}: ${size}\n`)
    expect(size).toBeLessThanOrEqual(BUDGET[name])
  })
})
