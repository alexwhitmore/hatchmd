// Hatch's editor against Tiptap and Lexical, each with its own Markdown support.
// Usage: node run.mjs [--rounds 5] [--no-build] [--build-only]. Writes results.json and RESULTS.md.
// Needs Playwright's Chromium (npx playwright install chromium) and the repo installed (pnpm install at the root).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { build } from 'esbuild'
import { diffLines } from 'diff'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d)
const ROUNDS = Number(arg('--rounds', 5))
const EDITORS = ['hatch', 'tiptap', 'lexical']
const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).length
const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return s[Math.floor((s.length - 1) / 2)]
}
const version = (p) => JSON.parse(fs.readFileSync(path.join(here, 'node_modules', p, 'package.json'), 'utf8')).version

// 1. Hatch's editor as npm ships it (scripts/build-editor-package.ts)
const dist = path.join(root, 'packages/editor/dist')
if (!process.argv.includes('--no-build')) execFileSync(path.join(root, 'node_modules/.bin/tsx'), ['scripts/build-editor-package.ts'], { cwd: root, stdio: 'inherit' })

// 2. The corpus: real READMEs from the packages this repo installs (pinned by pnpm-lock.yaml), 2-60 KB, every 4th by name, up to 100
const store = path.join(root, 'node_modules/.pnpm')
const seen = new Map()
for (const d of fs.readdirSync(store).sort()) {
  const nm = path.join(store, d, 'node_modules')
  if (!fs.existsSync(nm)) continue
  for (const top of fs.readdirSync(nm))
    for (const pkg of top.startsWith('@') ? fs.readdirSync(path.join(nm, top)).map((s) => `${top}/${s}`) : [top]) {
      if (seen.has(pkg)) continue
      const f = ['README.md', 'readme.md', 'Readme.md'].map((n) => path.join(nm, pkg, n)).find((p) => fs.existsSync(p) && fs.statSync(p).isFile())
      if (!f) continue
      const md = fs.readFileSync(f, 'utf8')
      if (md.length >= 2000 && md.length <= 60000) seen.set(pkg, md)
    }
}
const corpus = [...seen]
  .sort(([a], [b]) => a.localeCompare(b))
  .filter((_, i) => i % 4 === 0)
  .slice(0, 100)
  .map(([name, md]) => ({ name, md }))
// A long document: the corpus joined until it passes 500 KB, with a plain paragraph in the middle to type into
const MARK = 'Typing happens right here in the middle of this document'
let big = ''
for (let i = 0; big.length < 500_000; i++) big += corpus[i % corpus.length].md.replace(/\s*$/, '\n\n')
{
  const at = big.indexOf('\n## ', big.length / 2)
  big = `${big.slice(0, at)}\n\n${MARK}\n${big.slice(at)}`
}

// 3. One page per editor, bundled and minified like an app would
const out = path.join(here, 'out')
fs.rmSync(out, { recursive: true, force: true })
const size = {}
for (const ed of EDITORS) {
  const dir = path.join(out, ed)
  const r = await build({
    entryPoints: { page: path.join(here, 'page.js') },
    outdir: dir,
    bundle: true,
    splitting: true,
    format: 'esm',
    minify: true,
    target: 'es2022',
    metafile: true,
    logLevel: 'error',
    alias: { EDITOR: path.join(here, `editors/${ed}.js`), '@hatchmd/editor': dist },
    nodePaths: [path.join(root, 'packages/editor/node_modules'), path.join(root, 'node_modules')],
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  })
  // What the page loads first: the entry and the chunks it imports statically (lazy ones like Mermaid don't count)
  const files = Object.entries(r.metafile.outputs)
  const [entry, main] = files.find(([f]) => f.endsWith('/page.js'))
  const first = new Set([entry])
  for (const f of first) for (const i of r.metafile.outputs[f].imports) if (i.kind === 'import-statement' && !i.external && i.path.endsWith('.js')) first.add(i.path)
  // The stylesheet the page links (KaTeX's, which loads with the first equation, doesn't count)
  const css = main.cssBundle ? [main.cssBundle] : []
  size[ed] = { js: [...first].reduce((n, f) => n + gz(fs.readFileSync(path.resolve(f))), 0), css: css.reduce((n, f) => n + gz(fs.readFileSync(path.resolve(f))), 0) }
  if (process.env.DEBUG) console.log(ed, [...first], css)
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html><meta charset="utf-8">${css.map((f) => `<link rel="stylesheet" href="./${path.basename(f)}">`).join('')}<div id="app"></div><script type="module" src="./page.js"></script>`,
  )
}

fs.writeFileSync(path.join(out, 'long.md'), big)
if (process.argv.includes('--build-only')) process.exit(0)

const server = http
  .createServer((q, res) => {
    const f = path.join(out, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'))
    if (!f.startsWith(out) || !fs.existsSync(f)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }).end(fs.readFileSync(f))
  })
  .listen(0)
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
async function open(ed) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const pg = await ctx.newPage()
  const errors = []
  pg.on('pageerror', (e) => errors.push(e.message))
  await pg.goto(`${base}/${ed}/`)
  await pg.waitForFunction(() => window.benchReady)
  return { ctx, pg, errors }
}

// The paragraph to edit is picked in the Markdown, so every editor edits the same one:
// the last line of a prose paragraph that ends in plain words
function plainParagraph(md) {
  const lines = md.split('\n')
  let fence = false,
    start = -1
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      fence = !fence
      start = -1
      continue
    }
    if (fence) continue
    if (lines[i].trim() === '') {
      start = -1
      continue
    }
    if (start === -1) start = i === 0 || lines[i - 1].trim() === '' ? i : -2
    if (start < 0) continue
    if (i + 1 < lines.length && lines[i + 1].trim() === '' && /^[A-Za-z*_`[]/.test(lines[start]) && !/^\[[^\]]*\]:/.test(lines[start]) && /[A-Za-z][A-Za-z ,'’]{18}[A-Za-z][.:)]?$/.test(lines[i]))
      return lines[i]
  }
  return null
}
const caretAtEnd = (pg, line) =>
  pg.evaluate((t) => {
    const root = document.querySelector('[contenteditable="true"]')
    const p = [...root.querySelectorAll('p')].find((p) => (p.textContent ?? '').trimEnd().endsWith(t))
    if (!p) return false
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let last = null
    while (walk.nextNode()) last = walk.currentNode
    root.focus()
    const r = document.createRange()
    r.setStart(last, last.length)
    getSelection().removeAllRanges()
    getSelection().addRange(r)
    p.scrollIntoView({ block: 'center' })
    return true
  }, line.slice(-20))
const changed = (a, b) => diffLines(a, b).reduce((n, p) => n + (p.added || p.removed ? p.count : 0), 0)

const results = {
  meta: {
    date: new Date().toISOString(),
    node: process.version,
    chromium: browser.version(),
    cpu: os.cpus()[0]?.model,
    os: `${os.type()} ${os.release()}`,
    rounds: ROUNDS,
    files: corpus.length,
    bigBytes: big.length,
    versions: {
      '@hatchmd/editor': `local (${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()})`,
      '@tiptap/core': version('@tiptap/core'),
      '@tiptap/markdown': version('@tiptap/markdown'),
      lexical: version('lexical'),
      '@lexical/markdown': version('@lexical/markdown'),
    },
  },
  size,
  editors: {},
}

// 4. Markdown fidelity: open and read back with no edit, then type one word and read back
for (const ed of EDITORS) {
  const { ctx, pg, errors } = await open(ed)
  const rows = []
  for (const { name, md } of corpus) {
    await pg.evaluate((md) => window.bench.open(md), md)
    const untouched = await pg.evaluate(() => window.bench.getMarkdown())
    const row = { name, bytes: md.length, untouchedSame: untouched === md, untouchedLines: changed(md, untouched) }
    const target = plainParagraph(md)
    if (target && (await caretAtEnd(pg, target))) {
      await pg.keyboard.type(' hatch')
      await pg.waitForTimeout(30)
      const saved = await pg.evaluate(() => window.bench.getMarkdown())
      row.editLanded = saved.includes(`${target} hatch`) || saved.includes('hatch')
      row.editSame = saved === md.replace(target, `${target} hatch`)
      // Lines changed besides the edited one (which counts once removed, once added)
      row.editExtraLines = Math.max(0, changed(md, saved) - 2)
    }
    rows.push(row)
  }
  results.editors[ed] = { fidelity: rows, errors: [...errors] }
  await ctx.close()
  console.log(`fidelity ${ed}: ${rows.filter((r) => r.untouchedSame).length}/${rows.length} unchanged when only opened`)
}

// 5. Open time, memory and typing cost on the 500 KB document, editors alternating each round
const perf = Object.fromEntries(EDITORS.map((e) => [e, []]))
for (let round = 0; round < ROUNDS; round++)
  for (const ed of round % 2 ? [...EDITORS].reverse() : EDITORS) {
    const { ctx, pg } = await open(ed)
    const cdp = await ctx.newCDPSession(pg)
    await cdp.send('Performance.enable')
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
    const r = { open: await pg.evaluate((md) => window.bench.open(md), big) }
    // Typing is measured once the page has settled (pictures failed to load, deferred work done), the same for each editor
    await pg.waitForTimeout(1500)
    await pg.evaluate(() => new Promise((ok) => requestIdleCallback(ok, { timeout: 2000 })))
    await cdp.send('HeapProfiler.collectGarbage')
    r.heapMB = (await metrics()).JSHeapUsedSize / 1048576
    if (await caretAtEnd(pg, MARK)) {
      const text = 'the quick brown fox jumps over'
      const m0 = await metrics()
      for (const ch of text) {
        await pg.keyboard.type(ch)
        await pg.evaluate(() => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0))))
      }
      await pg.waitForTimeout(300)
      const m1 = await metrics()
      // Main-thread work per key: script, style, layout and paint, including any work debounced after typing
      r.perKeyMs = ((m1.TaskDuration - m0.TaskDuration) * 1000) / text.length
    }
    perf[ed].push(r)
    await ctx.close()
  }
for (const ed of EDITORS)
  results.editors[ed].perf = { runs: perf[ed], openMs: median(perf[ed].map((r) => r.open)), heapMB: median(perf[ed].map((r) => r.heapMB)), perKeyMs: median(perf[ed].map((r) => r.perKeyMs)) }
await browser.close()
server.close()
fs.writeFileSync(path.join(here, 'results.json'), JSON.stringify(results, null, 2))

// 6. The table
const kb = (n) => `${(n / 1024).toFixed(1)} KB`
const fid = (ed) => results.editors[ed].fidelity
const lines = [
  `# Results`,
  ``,
  `${results.meta.date.slice(0, 10)}. ${results.meta.cpu}, ${results.meta.os}, Chromium ${results.meta.chromium}, Node ${results.meta.node}. Medians of ${ROUNDS} alternating runs. Versions: ${Object.entries(
    results.meta.versions,
  )
    .map(([k, v]) => `${k} ${v}`)
    .join(', ')}.`,
  ``,
  `| | ${EDITORS.join(' | ')} |`,
  `|---|${EDITORS.map(() => '---').join('|')}|`,
  `| JS, gzip | ${EDITORS.map((e) => kb(size[e].js)).join(' | ')} |`,
  `| CSS, gzip | ${EDITORS.map((e) => (size[e].css ? kb(size[e].css) : 'none (bring your own)')).join(' | ')} |`,
  `| Files that come back byte for byte when only opened (of ${corpus.length}) | ${EDITORS.map((e) => fid(e).filter((r) => r.untouchedSame).length).join(' | ')} |`,
  `| Lines changed by only opening, median per file | ${EDITORS.map((e) => median(fid(e).map((r) => r.untouchedLines))).join(' | ')} |`,
  `| Files where a one-word edit changes only that line | ${EDITORS.map((e) => `${fid(e).filter((r) => r.editSame).length} of ${fid(e).filter((r) => r.editExtraLines !== undefined).length}`).join(' | ')} |`,
  `| Other lines a one-word edit rewrites, median | ${EDITORS.map((e) =>
    median(
      fid(e)
        .filter((r) => r.editExtraLines !== undefined)
        .map((r) => r.editExtraLines),
    ),
  ).join(' | ')} |`,
  `| Open the ${kb(big.length)} document | ${EDITORS.map((e) => `${results.editors[e].perf.openMs.toFixed(0)} ms`).join(' | ')} |`,
  `| Main-thread work per key in it | ${EDITORS.map((e) => `${results.editors[e].perf.perKeyMs?.toFixed(1)} ms`).join(' | ')} |`,
  `| JS heap with it open, after GC | ${EDITORS.map((e) => `${results.editors[e].perf.heapMB.toFixed(1)} MB`).join(' | ')} |`,
  ``,
]
fs.writeFileSync(path.join(here, 'RESULTS.md'), lines.join('\n'))
console.log(lines.join('\n'))
