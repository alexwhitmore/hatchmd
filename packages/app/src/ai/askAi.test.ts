import { describe, expect, it } from 'vitest'
import type { ChatProvider, ChatRequest, StreamEvent } from '@hatch/ai'
import { askAi, askAiPrompt } from './askAi.ts'
import type { AiConfig, KeyProvider } from './config.ts'

const REQ = { instruction: 'Make shorter', text: 'We really need a roof.', before: 'First. ', after: '' }

function fakeConfig(picked: string, keys: Partial<Record<KeyProvider, StreamEvent[]>>, seen: ChatRequest[] = []): AiConfig {
  const provider = (events: StreamEvent[]): ChatProvider => ({
    id: 'fake',
    kind: 'model',
    async *stream(req) {
      seen.push(req)
      yield* events
    },
  })
  return {
    state: { settings: { provider: picked } },
    load: async () => {},
    service: async (which: KeyProvider) => (keys[which] ? provider(keys[which]) : null),
    model: (which: KeyProvider) => `${which}-model`,
  } as unknown as AiConfig
}
const collect = async (it: AsyncIterable<string>) => {
  let out = ''
  for await (const piece of it) out += piece
  return out
}

describe('Ask AI in the app', () => {
  it('sends only the passage, what is beside it, the note name and the ask', () => {
    const prompt = askAiPrompt(REQ, 'Cabin')
    expect(prompt).toContain('Note: Cabin')
    expect(prompt).toContain('<passage>\nWe really need a roof.\n</passage>')
    expect(prompt).toContain('<before>\nFirst. \n</before>')
    expect(prompt).not.toContain('<after>')
    expect(prompt.endsWith('What to do: Make shorter')).toBe(true)
  })

  it('streams the text from the provider picked in the chat, with no tools', async () => {
    const seen: ChatRequest[] = []
    const config = fakeConfig(
      'anthropic',
      {
        anthropic: [
          { type: 'thinking', delta: 'hm' },
          { type: 'text', delta: 'We need ' },
          { type: 'text', delta: 'a roof.' },
          { type: 'done', reason: 'end' },
        ],
      },
      seen,
    )
    expect(await collect(askAi(config, REQ, 'Cabin', new AbortController().signal))).toBe('We need a roof.')
    expect(seen[0]!.model).toBe('anthropic-model')
    expect(seen[0]!.tools).toEqual([])
  })

  it('uses a keyed service when an agent is picked in the chat', async () => {
    const config = fakeConfig('agent:claude', { openai: [{ type: 'text', delta: 'Short.' }] })
    expect(await collect(askAi(config, REQ, null, new AbortController().signal))).toBe('Short.')
  })

  it('says where to add a key when there is none', async () => {
    await expect(collect(askAi(fakeConfig('anthropic', {}), REQ, null, new AbortController().signal))).rejects.toThrow('Add one in Settings, AI')
  })

  it("passes on what went wrong, in the provider's words", async () => {
    const config = fakeConfig('anthropic', { anthropic: [{ type: 'error', error: { code: 'bad_key', message: 'Anthropic did not accept the API key.' } }] })
    await expect(collect(askAi(config, REQ, null, new AbortController().signal))).rejects.toThrow('did not accept the API key')
  })
})
