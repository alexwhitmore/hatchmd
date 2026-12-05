// POST /api/chat with {"message": "..."} and a Bearer AGENT_TOKEN: the agent reads the vault, answers, and files what's worth keeping.
// Streams the answer as plain text.
import { hatchTools, type HatchTools } from '@hatchmd/ai-sdk'
import { stepCountIs, streamText } from 'ai'
import { blobVault } from '../lib/blob.js'

// Read anything, add to notes, never rewrite or move them: a note someone planted instructions in can't make the agent
// rewrite the vault. Add 'replace_in_note' or 'move_note' if your agent should edit too
const TOOLS = ['vault_guide', 'search_notes', 'list_notes', 'query_notes', 'read_note', 'list_tags', 'create_note', 'append_to_note', 'add_to_section', 'add_to_daily_note']

// One vault per warm instance. The tools see writes made elsewhere: they look at the store again before each call
let hatch: Promise<HatchTools> | undefined

const same = async (a: string, b: string) => {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
  return Buffer.from(x!).equals(Buffer.from(y!))
}

export async function POST(request: Request) {
  // The agent spends your model budget and writes to your vault: only callers with the token get in
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
  if (!process.env.AGENT_TOKEN || !(await same(token, process.env.AGENT_TOKEN))) return new Response('Unauthorized', { status: 401 })
  const { message } = (await request.json().catch(() => ({}))) as { message?: unknown }
  if (typeof message !== 'string' || !message.trim() || message.length > 8000) return Response.json({ error: 'Send {"message": "..."}' }, { status: 400 })
  // A failed start (the store was briefly unreachable) is tried again on the next request, not kept
  hatch ??= hatchTools({ fs: blobVault(), name: process.env.VAULT_NAME ?? 'Team', only: TOOLS }).catch((e: unknown) => {
    hatch = undefined
    throw e
  })
  const { tools, instructions: vaultGuide } = await hatch
  const result = streamText({
    // Through Vercel's AI Gateway: no key to set on Vercel. Any AI SDK model works here
    model: process.env.MODEL ?? 'anthropic/claude-sonnet-5.5',
    instructions: `${vaultGuide}\n\nYou are a teammate with a shared notes vault as memory. Search it before answering. When you learn something the team should keep (a decision, a customer detail, a how-to), file it as a note or add it to the right one, and say where.`,
    tools,
    stopWhen: stepCountIs(10),
    prompt: message,
  })
  return result.toTextStreamResponse()
}
