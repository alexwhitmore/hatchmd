/**
 * WebMCP benchmark: the same task in Hatch, done by Claude Code two ways.
 *
 *   browser  Playwright MCP, the usual browser tools, in a browser without
 *            WebMCP: read the page's accessibility snapshot, then click and type
 *   mixed    Playwright MCP in a browser with WebMCP: its browser tools plus
 *            the page's own tools, which it lists as webmcp_<name>
 *   webmcp   only the tools Hatch gives the browser's agent through WebMCP
 *            (packages/app/src/ai/webmcp.ts), through bridge.mjs
 *
 * Each run gets a fresh browser and vault, the same prompt and model. It
 * prints tool calls, text read, time, tokens and cost per run, and whether
 * the vault ended up right, then medians. Results also go to a JSON file.
 *
 * Usage: node bench/webmcp/run.mjs <hatch url> [--runs 3] [--model sonnet] [--modes browser,mixed,webmcp] [--timeout 600] [--out results.json]
 *
 * Medians are over the runs that did the task right. Failed runs are counted
 * in `passed` and kept in the JSON.
 * Needs Claude Code (`claude`) signed in, and Playwright's Chromium.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : fallback
}
const URL_ = (args.find((a) => /^https?:/.test(a)) ?? 'http://localhost:4390').replace(/\/$/, '')
const RUNS = Number(opt('runs', '3'))
const MODEL = opt('model', 'sonnet')
const MODES = opt('modes', 'browser,mixed,webmcp').split(',')
const OUT = opt('out', null)
const TIMEOUT_S = Number(opt('timeout', '600'))
const PLAYWRIGHT_MCP = '@playwright/mcp@0.0.86'
const BRIDGE = fileURLToPath(new URL('./bridge.mjs', import.meta.url))

export const TASK = `Hatch, a notes app, is open in the browser. Do this in it:
1. Make a new note called "Porch plan" in the Projects folder, with a checklist of two items: "Measure the deck" and "Buy screws".
2. At the end of the note called Cabin, add this line: See [[Porch plan]]
3. Switch Hatch to the dark theme.
Say "done" when it is all finished.`

/** What the vault and app look like after a run, read from a second tab on the same storage */
async function verify(context) {
  const p = await context.newPage()
  await p.goto(`${URL_}/?e2e`)
  await p.waitForSelector('.h-editor', { timeout: 20000 })
  const got = await p.evaluate(async () => {
    const v = globalThis.__hatch.state.vault
    // This tab may have opened from the saved index: look at the files themselves
    await v.syncFromDisk()
    const want = 'Projects/Porch plan.md'
    const porch = (await v.fs.exists(want)) ? { path: want } : v.entries().find((e) => /(^|\/)Porch plan\.md$/i.test(e.path))
    const text = porch ? await v.read(porch.path) : ''
    const cabin = await v.read('Projects/Cabin.md')
    return {
      porchPath: porch?.path ?? null,
      items: ['Measure the deck', 'Buy screws'].every((i) => new RegExp(`^\\s*[-*] \\[[ xX]\\] ${i}\\s*$`, 'm').test(text)),
      link: /See \[\[Porch plan\]\]\s*$/.test(cabin.trimEnd()),
      dark: globalThis.__hatch.state.theme.appearance === 'dark',
    }
  })
  await p.close()
  return { ...got, ok: got.porchPath === 'Projects/Porch plan.md' && got.items && got.link && got.dark }
}

/** Run Claude Code once and read its stream: tool calls, text the tools handed back, usage and cost */
function claude(mcpConfig, cwd) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(
      'claude',
      [
        '-p',
        TASK,
        '--model',
        MODEL,
        '--output-format',
        'stream-json',
        '--verbose',
        '--mcp-config',
        mcpConfig,
        '--strict-mcp-config',
        '--tools',
        '',
        '--allowedTools',
        'mcp__page',
        '--no-session-persistence',
        '--setting-sources',
        '',
      ],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let buf = ''
    const stats = { calls: 0, chars: 0, tools: {}, result: null }
    child.stdout.on('data', (d) => {
      buf += d
      let nl
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        let ev
        try {
          ev = JSON.parse(line)
        } catch {
          continue
        }
        for (const c of ev.message?.content ?? []) {
          if (c.type === 'tool_use') {
            stats.calls++
            stats.tools[c.name] = (stats.tools[c.name] ?? 0) + 1
          }
          if (c.type === 'tool_result') stats.chars += (Array.isArray(c.content) ? c.content.map((x) => x.text ?? '').join('') : String(c.content ?? '')).length
        }
        if (ev.type === 'result') stats.result = ev
      }
    })
    let err = ''
    child.stderr.on('data', (d) => (err += d))
    // A run that's stuck counts as failed, not as cheap
    const limit = setTimeout(() => {
      err += `\nStopped after ${TIMEOUT_S} s`
      child.kill()
    }, TIMEOUT_S * 1000)
    child.on('close', () => {
      clearTimeout(limit)
      resolve({ ...stats, ms: Date.now() - started, err: err.slice(-500) })
    })
  })
}

async function once(mode, n) {
  const port = 9300 + Math.floor(Math.random() * 600)
  const webmcp = mode !== 'browser'
  const browser = await chromium.launch({ args: [...(webmcp ? ['--enable-features=WebMCP'] : []), `--remote-debugging-port=${port}`] })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.goto(`${URL_}/`)
  await page.waitForSelector('.h-editor', { timeout: 20000 })
  if (webmcp) await page.waitForFunction(async () => (await document.modelContext.getTools()).length > 0, null, { timeout: 20000 })
  const dir = mkdtempSync(join(tmpdir(), `hatch-bench-${mode}-`))
  const cdp = `http://127.0.0.1:${port}`
  const server = mode !== 'webmcp' ? { command: 'npx', args: ['-y', PLAYWRIGHT_MCP, '--cdp-endpoint', cdp] } : { command: process.execPath, args: [BRIDGE, cdp, join(dir, 'calls.jsonl')] }
  const cfg = join(dir, 'mcp.json')
  writeFileSync(cfg, JSON.stringify({ mcpServers: { page: server } }))
  const r = await claude(cfg, dir)
  const check = await verify(context).catch((e) => ({ ok: false, error: String(e) }))
  await browser.close()
  const u = r.result?.usage ?? {}
  const row = {
    mode,
    run: n,
    ok: check.ok,
    check,
    toolCalls: r.calls,
    tools: r.tools,
    textRead: r.chars,
    seconds: Math.round(r.ms / 100) / 10,
    turns: r.result?.num_turns ?? null,
    inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    costUsd: r.result?.total_cost_usd ?? null,
    answer: String(r.result?.result ?? '').slice(0, 200),
    ...(r.result ? {} : { error: r.err }),
  }
  console.log(JSON.stringify(row))
  return row
}

const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').toSorted((a, b) => a - b)
  if (!s.length) return null
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

const rows = []
for (let n = 1; n <= RUNS; n++) for (const mode of MODES) rows.push(await once(mode, n))
// Medians over the runs that did the task: one that gave up early would look cheap
const summary = MODES.map((mode) => {
  const all = rows.filter((r) => r.mode === mode)
  const mine = all.filter((r) => r.ok)
  return {
    mode,
    passed: `${mine.length}/${all.length}`,
    toolCalls: median(mine.map((r) => r.toolCalls)),
    textRead: median(mine.map((r) => r.textRead)),
    seconds: median(mine.map((r) => r.seconds)),
    tokens: median(mine.map((r) => r.inputTokens + r.outputTokens)),
    costUsd: median(mine.map((r) => r.costUsd)),
  }
})
console.table(summary)
if (OUT) writeFileSync(OUT, JSON.stringify({ model: MODEL, url: URL_, task: TASK, runs: rows, summary }, null, 2) + '\n')
