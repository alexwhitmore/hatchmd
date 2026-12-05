/**
 * The agent-memory demo: an AI SDK agent with a Hatch vault as its memory turns
 * a standup into board cards and a chat post, while the board and chat beside
 * it update from the same folder.
 *
 *   ANTHROPIC_API_KEY=... pnpm --filter @hatch/shadcn-demo agent-demo
 *   open http://127.0.0.1:5188/split.html, and it starts on its own
 *
 * The vault is a new folder each run, made from the demo workspace. Serves the
 * built demo app (vite build first: `DEMO_DIST`, default dist/), the folder
 * read-only at /fs, the agent's steps at /events, and the page at /agent.html.
 * With DEMO_SCRIPTED=1 a scripted model stands in, to check the wiring.
 */
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { createAnthropic } from '@ai-sdk/anthropic'
import { hatchTools } from '@hatch/ai-sdk'
import { starterWorkspace } from '@hatch/team-model'
import { normalizePath } from '@hatch/vault'
import { NodeFileSystem } from '@hatch/vault/node'
import { type LanguageModel, stepCountIs, streamText } from 'ai'
import { AGENT_PAGE, splitPage } from './pages.ts'
import { scriptedModel } from './scripted.ts'

const PORT = Number(process.env.PORT ?? 5188)
const DIST = resolve(process.env.DEMO_DIST ?? join(import.meta.dirname, '../../dist'))

const PROMPT = `Standup, ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}:

Priya: The pricing page is done, it went live this morning.
Sam: I fixed the footer links on iOS. Needs a review before it ships.
Alex: We can't launch without a status page. Priya said she'd take it. Someone also needs to write the changelog for launch day.

Update the Website board to match, and post a short summary in #general.`

const SYSTEM = `You are the team's agent, with the team's notes vault as your memory. Read Team.md first: it says how tasks and chat messages are written. Change a task's status by editing its status property. New tasks get the next id in their project. Post in chat as Agent. Work quickly, then end with one short line saying what you changed.`

/** Only reading and adding: the demo's agent can't move or delete notes */
const TOOLS = ['vault_guide', 'search_notes', 'list_notes', 'read_note', 'create_note', 'append_to_note', 'add_to_section', 'replace_in_note']

function model(): LanguageModel {
  if (process.env.DEMO_SCRIPTED) return scriptedModel()
  if (process.env.ANTHROPIC_API_KEY) return createAnthropic()(process.env.MODEL ?? 'claude-sonnet-5-5')
  if (process.env.AI_GATEWAY_API_KEY) return process.env.MODEL ?? 'anthropic/claude-sonnet-5.5'
  throw new Error('Set ANTHROPIC_API_KEY (or AI_GATEWAY_API_KEY, or DEMO_SCRIPTED=1 to check the wiring)')
}

const dir = await mkdtemp(join(tmpdir(), 'hatch-agent-demo-'))
const fs = new NodeFileSystem(dir)
for (const [path, text] of Object.entries(starterWorkspace())) await fs.writeText(path, text)
const llm = model()
const MODEL_NAME = typeof llm === 'string' ? llm : process.env.DEMO_SCRIPTED ? 'A scripted stand-in' : llm.modelId

/** Every step the agent takes, kept so a page that connects late still shows them */
const steps: object[] = []
const listeners = new Set<ServerResponse>()
const emit = (e: object) => {
  steps.push(e)
  for (const res of listeners) res.write(`data: ${JSON.stringify(e)}\n\n`)
}

let started = false
async function run() {
  if (started) return
  started = true
  emit({ type: 'model', name: MODEL_NAME })
  emit({ type: 'prompt', text: PROMPT })
  const hatch = await hatchTools({ fs, name: 'Northwind', only: TOOLS })
  try {
    const result = streamText({ model: llm, instructions: `${hatch.instructions}\n\n${SYSTEM}`, tools: hatch.tools, stopWhen: stepCountIs(24), prompt: PROMPT })
    for await (const part of result.stream) {
      if (part.type === 'text-delta') emit({ type: 'text', text: part.text })
      else if (part.type === 'tool-call') emit({ type: 'tool', name: part.toolName, input: part.input as unknown })
      else if (part.type === 'tool-error') emit({ type: 'tool-error', name: part.toolName })
      else if (part.type === 'error') emit({ type: 'error', text: String(part.error) })
    }
  } catch (e) {
    emit({ type: 'error', text: e instanceof Error ? e.message : String(e) })
  } finally {
    emit({ type: 'done' })
    await hatch.close()
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  try {
    if (url.pathname === '/fs/list') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await fs.list()))
    if (url.pathname === '/fs/read') {
      // normalizePath refuses anything that climbs out of the folder
      const path = normalizePath(url.searchParams.get('path') ?? '')
      const data = await fs.readBinary(path)
      return void res.writeHead(200).end(req.method === 'HEAD' ? undefined : data)
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      for (const e of steps) res.write(`data: ${JSON.stringify(e)}\n\n`)
      listeners.add(res)
      req.on('close', () => listeners.delete(res))
      return
    }
    if (url.pathname === '/run' && req.method === 'POST') {
      void run()
      return void res.writeHead(202).end()
    }
    if (url.pathname === '/agent.html') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(AGENT_PAGE)
    if (url.pathname === '/split.html') return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(splitPage())
    // The built demo app
    const file = resolve(DIST, `.${url.pathname === '/' ? '/index.html' : url.pathname}`)
    if (!file.startsWith(DIST)) return void res.writeHead(404).end()
    const found = await stat(file).catch(() => null)
    if (!found?.isFile()) return void res.writeHead(200, { 'content-type': TYPES['.html'] }).end(await readFile(join(DIST, 'index.html')))
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  } catch {
    res.writeHead(404).end()
  }
}

createServer((req, res) => void handle(req, res)).listen(PORT, '127.0.0.1', () => console.log(`Agent demo on http://127.0.0.1:${PORT}/split.html, vault in ${dir}`))
