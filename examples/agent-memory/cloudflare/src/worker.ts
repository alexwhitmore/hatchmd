// POST /chat with {"message": "...", "conversation": "any-id"} and a Bearer AGENT_TOKEN.
// The agent reads and writes the Hatch vault in R2; the conversation so far lives in D1.
import { createAnthropic } from '@ai-sdk/anthropic'
import { hatchTools, type HatchTools } from '@hatchmd/ai-sdk'
import { r2FileSystem } from '@hatchmd/ai-sdk/r2'
import { type ModelMessage, stepCountIs, streamText } from 'ai'

interface Env {
  VAULT: R2Bucket
  DB: D1Database
  ANTHROPIC_API_KEY: string
  AGENT_TOKEN: string
  VAULT_NAME: string
  MODEL: string
}

/** Turns of a conversation sent back to the model */
const HISTORY = 20

// Read anything, add to notes, never rewrite or move them: a note someone planted instructions in can't make the agent
// rewrite the vault. Add 'replace_in_note' or 'move_note' if your agent should edit too
const TOOLS = ['vault_guide', 'search_notes', 'list_notes', 'query_notes', 'read_note', 'list_tags', 'create_note', 'append_to_note', 'add_to_section', 'add_to_daily_note']

// One vault per isolate, reused across requests. It re-reads only notes that changed in R2 before each tool call
let hatch: Promise<HatchTools> | undefined

const same = async (a: string, b: string) => {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
  return crypto.subtle.timingSafeEqual(x!, y!)
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (request.method !== 'POST' || url.pathname !== '/chat') return new Response('Not found', { status: 404 })
    const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
    if (!env.AGENT_TOKEN || !(await same(token, env.AGENT_TOKEN))) return new Response('Unauthorized', { status: 401 })

    const body = (await request.json().catch(() => ({}))) as { message?: unknown; conversation?: unknown }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    const conversation = body.conversation ?? 'default'
    if (!message || message.length > 8000 || typeof conversation !== 'string' || !/^[\w-]{1,64}$/.test(conversation)) {
      return Response.json({ error: 'Send {"message": "...", "conversation": "letters, digits, - and _"}' }, { status: 400 })
    }

    // A failed start (R2 briefly unreachable) is tried again on the next request, not kept
    hatch ??= hatchTools({ fs: r2FileSystem(env.VAULT), name: env.VAULT_NAME, only: TOOLS }).catch((e: unknown) => {
      hatch = undefined
      throw e
    })
    const { tools, instructions: vaultGuide } = await hatch
    const { results } = await env.DB.prepare('SELECT role, content FROM messages WHERE conversation = ? ORDER BY id DESC LIMIT ?').bind(conversation, HISTORY).all<{ role: 'user' | 'assistant'; content: string }>()
    const messages: ModelMessage[] = [...results.reverse(), { role: 'user', content: message }]

    const result = streamText({
      model: createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(env.MODEL),
      instructions: `${vaultGuide}\n\nYou are a teammate with a shared notes vault as memory. Search it before answering. When you learn something the team should keep (a decision, a customer detail, a how-to), file it as a note or add it to the right one, and say where.`,
      tools,
      stopWhen: stepCountIs(10),
      messages,
      onFinish: ({ text }) => {
        // A run that stopped on a tool call has no closing text. Keep neither turn: an empty one would be sent back
        // with every later message, and the model's API refuses empty text
        if (!text.trim()) return
        const now = Date.now()
        ctx.waitUntil(
          env.DB.batch([
            env.DB.prepare('INSERT INTO messages (conversation, role, content, at) VALUES (?, ?, ?, ?)').bind(conversation, 'user', message, now),
            env.DB.prepare('INSERT INTO messages (conversation, role, content, at) VALUES (?, ?, ?, ?)').bind(conversation, 'assistant', text, now),
          ]),
        )
      },
    })
    return result.toTextStreamResponse()
  },
} satisfies ExportedHandler<Env>
