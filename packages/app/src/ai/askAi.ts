import type { ChatProvider } from '@hatch/ai'
import type { AskAiRequest } from '@hatch/editor'
import type { AiConfig, KeyProvider } from './config.ts'

/**
 * Ask AI from the selection toolbar: rewrite the selected text as asked. It
 * uses the chat's provider and model, through an API key. Nothing goes along
 * but the selection, the words beside it and the note's name, and the answer
 * only comes back as text: the editor puts it in when the person says so.
 */

const ASK_AI_SYSTEM = `You edit a short passage from a person's note, as they ask.
Reply with only the new passage, ready to take its place: no introduction, no explanation, no quotes or code fence around it.
Write Markdown. Keep the passage's language, voice and formatting (bold, links, [[note links]]) unless asked to change them.
The text before and after the passage is there for context only. Never repeat it.`

/** The message the model gets */
export function askAiPrompt(req: AskAiRequest, note: string | null): string {
  const parts: string[] = []
  if (note) parts.push(`Note: ${note}`)
  if (req.before.trim()) parts.push(`Text before the passage:\n<before>\n${req.before}\n</before>`)
  parts.push(`Passage:\n<passage>\n${req.text}\n</passage>`)
  if (req.after.trim()) parts.push(`Text after the passage:\n<after>\n${req.after}\n</after>`)
  parts.push(`What to do: ${req.instruction}`)
  return parts.join('\n\n')
}

/** The service that answers: the one picked in the chat, or else any with a key. Agents are left out, they edit files themselves */
async function pick(config: AiConfig): Promise<{ provider: ChatProvider; model: string }> {
  await config.load()
  const picked = config.state.settings.provider
  const order: KeyProvider[] = picked === 'openai' ? ['openai', 'anthropic'] : ['anthropic', 'openai']
  for (const which of order) {
    // An agent picked in the chat: a keyed service still answers, if there is one
    if (picked !== which && !picked.startsWith('agent:')) continue
    const provider = await config.service(which)
    if (!provider) continue
    const model = config.model(which)
    if (!model) throw new Error('Pick a model at the top of the chat first.')
    return { provider, model }
  }
  throw new Error('Ask AI needs an API key. Add one in Settings, AI.')
}

/** The new text as it arrives */
export async function* askAi(config: AiConfig, req: AskAiRequest, note: string | null, signal: AbortSignal): AsyncGenerator<string> {
  const { provider, model } = await pick(config)
  const stream = provider.stream({ model, system: ASK_AI_SYSTEM, messages: [{ role: 'user', text: askAiPrompt(req, note) }], tools: [] }, signal)
  for await (const e of stream) {
    if (e.type === 'text') yield e.delta
    else if (e.type === 'error') throw new Error(e.error.message)
    else if (e.type === 'done' && e.reason === 'refusal') throw new Error('The model would not do that. Try asking another way.')
  }
}
