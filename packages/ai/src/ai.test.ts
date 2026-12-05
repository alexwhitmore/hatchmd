import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { anthropicMessages, anthropicProvider, thinksAdaptively } from './anthropic.ts'
import { ChatFailure, httpError, redact } from './errors.ts'
import { openAiMessages, openAiProvider } from './openai.ts'
import { checkProposal, ProposalBook, replaceOnce } from './proposals.ts'
import { runTurn } from './runner.ts'
import { SseParser } from './sse.ts'
import { describeCall, type NoteSource, notePath, vaultTools } from './tools.ts'
import type { ChatMessage, ChatProvider, ChatRequest, Fetch, StreamEvent } from './types.ts'

/** A streaming response whose body arrives in the given pieces */
function sse(chunks: string[], status = 200): Response {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(enc.encode(chunk))
        c.close()
      },
    }),
    { status, headers: { 'content-type': 'text/event-stream' } },
  )
}
/** Cut text into pieces of `n` bytes, so events and characters are split anywhere */
function pieces(text: string, n: number): Response {
  const bytes = new TextEncoder().encode(text)
  const chunks: Uint8Array[] = []
  for (let i = 0; i < bytes.length; i += n) chunks.push(bytes.slice(i, i + n))
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(chunk)
        c.close()
      },
    }),
  )
}
const ev = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const data = (d: unknown) => `data: ${typeof d === 'string' ? d : JSON.stringify(d)}\n\n`

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = []
  for await (const e of it) out.push(e)
  return out
}
const text = (events: StreamEvent[]) => events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('')
const REQ: ChatRequest = { model: 'm', system: 'sys', messages: [{ role: 'user', text: 'hi' }], tools: [{ name: 'read_note', description: 'Read', parameters: { type: 'object' } }] }
const signal = () => new AbortController().signal

const CAROUSEL_COMPONENT = readFileSync(join(import.meta.dirname, '../../blocks/src/testdata/carousel.yaml'), 'utf8')

describe('server-sent events', () => {
  it('reads events split anywhere, with either kind of line break', () => {
    const p = new SseParser()
    expect(p.push('event: a\nda')).toEqual([])
    expect(p.push('ta: one\n')).toEqual([])
    expect(p.push('\ndata: two\r')).toEqual([{ event: 'a', data: 'one' }])
    expect(p.push('\n\r\n')).toEqual([{ event: 'message', data: 'two' }])
    expect(p.push(': a comment\ndata: x\ndata: y\n\n')).toEqual([{ event: 'message', data: 'x\ny' }])
    expect(p.push('data:no space\n\n')).toEqual([{ event: 'message', data: 'no space' }])
    // The stream ends without the last blank line
    expect(p.push('data: last')).toEqual([])
    expect(p.end()).toEqual([{ event: 'message', data: 'last' }])
  })
})

const ANTHROPIC_STREAM =
  ev('message_start', { type: 'message_start', message: { id: 'm1' } }) +
  ev('ping', { type: 'ping' }) +
  ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me look. ' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Café ☕' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 0 }) +
  ev('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_note', input: {} } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"note": "Proj' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'ects/Cabin.md"}' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 1 }) +
  ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } }) +
  ev('message_stop', { type: 'message_stop' })

describe('Anthropic provider', () => {
  it('streams text and tool calls, however the bytes are cut', async () => {
    for (const size of [1, 7, 64, 100_000]) {
      const events = await collect(anthropicProvider({ apiKey: 'k', fetch: async () => pieces(ANTHROPIC_STREAM, size) }).stream(REQ, signal()))
      expect(text(events)).toBe('Let me look. Café ☕')
      expect(events.filter((e) => e.type === 'tool_call')).toEqual([{ type: 'tool_call', call: { id: 'toolu_1', name: 'read_note', input: { note: 'Projects/Cabin.md' } } }])
      expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool_use' })
    }
  })

  it('sends the key, the browser header and the transcript', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fetch: Fetch = async (url, init) => {
      seen = { url, init: init! }
      return sse([ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })])
    }
    const messages: ChatMessage[] = [
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'Looking', toolCalls: [{ id: 't1', name: 'read_note', input: { note: 'A' } }] },
      { role: 'tool', results: [{ id: 't1', name: 'read_note', output: 'text', isError: true }] },
    ]
    await collect(anthropicProvider({ apiKey: 'sk-test', fetch }).stream({ ...REQ, messages }, signal()))
    expect(seen!.url).toBe('https://api.anthropic.com/v1/messages')
    const h = seen!.init.headers as Record<string, string>
    expect(h['x-api-key']).toBe('sk-test')
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true')
    expect(h['anthropic-version']).toBe('2023-06-01')
    const body = JSON.parse(seen!.init.body as string)
    expect(body).toMatchObject({ model: 'm', system: 'sys', stream: true, tools: [{ name: 'read_note', input_schema: { type: 'object' } }] })
    expect(body.messages).toEqual(anthropicMessages(messages))
    expect(body.messages[1].content).toEqual([
      { type: 'text', text: 'Looking' },
      { type: 'tool_use', id: 't1', name: 'read_note', input: { note: 'A' } },
    ])
    expect(body.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'text', is_error: true }] })
  })

  it('says what to do when the key is wrong, the service is busy or the network is down', async () => {
    const run = (fetch: Fetch) => collect(anthropicProvider({ apiKey: 'k', fetch }).stream(REQ, signal()))
    expect(await run(async () => new Response(JSON.stringify({ error: { message: 'invalid x-api-key' } }), { status: 401 }))).toEqual([
      { type: 'error', error: { code: 'bad_key', message: 'Anthropic did not accept the API key. Check it in Settings, AI.' } },
    ])
    expect((await run(async () => sse([ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })])))[0]).toMatchObject({ type: 'error', error: { code: 'provider' } })
    expect((await run(async () => Promise.reject(new TypeError('Failed to fetch'))))[0]).toMatchObject({ type: 'error', error: { code: 'network' } })
    // The key never shows up in an error
    expect(JSON.stringify(await collect(anthropicProvider({ apiKey: 'sk-secret', fetch: async () => new Response('sk-secret is bad', { status: 400 }) }).stream(REQ, signal())))).not.toContain(
      'sk-secret',
    )
  })

  it('stopping ends the turn quietly', async () => {
    const stop = new AbortController()
    const fetch: Fetch = (_u, init) =>
      new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        stop.abort()
      })
    expect(await collect(anthropicProvider({ apiKey: 'k', fetch }).stream(REQ, stop.signal))).toEqual([{ type: 'done', reason: 'stopped' }])
  })

  it('lists models', async () => {
    const p = anthropicProvider({
      apiKey: 'k',
      fetch: async (url) => (url.includes('/v1/models') ? new Response(JSON.stringify({ data: [{ id: 'claude-x', display_name: 'Claude X' }] })) : new Response('', { status: 404 })),
    })
    expect(await p.models!()).toEqual([{ id: 'claude-x', label: 'Claude X' }])
    await expect(anthropicProvider({ apiKey: 'bad', fetch: async () => new Response('{}', { status: 401 }) }).models!()).rejects.toBeInstanceOf(ChatFailure)
  })
})

const chunk = (delta: unknown, finish: string | null = null) => data({ id: 'c', choices: [{ index: 0, delta, finish_reason: finish }] })
const OPENAI_STREAM =
  chunk({ role: 'assistant', content: '' }) +
  chunk({ content: 'Let me ' }) +
  chunk({ content: 'look. ☕' }) +
  chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'read_note', arguments: '' } }] }) +
  chunk({ tool_calls: [{ index: 0, function: { arguments: '{"note":' } }] }) +
  chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'search_notes', arguments: '{"query":"cab' } }] }) +
  chunk({ tool_calls: [{ index: 0, function: { arguments: ' "Cabin"}' } }] }) +
  chunk({ tool_calls: [{ index: 1, function: { arguments: 'in"}' } }] }) +
  chunk({}, 'tool_calls') +
  data('[DONE]')

const THINKING_STREAM =
  ev('message_start', { type: 'message_start', message: { id: 'm2' } }) +
  ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'The cabin note ' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'has the dates.' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 0 }) +
  ev('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: 'opaque' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 1 }) +
  ev('content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'Reading it.' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 2 }) +
  ev('content_block_start', { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'toolu_2', name: 'read_note', input: {} } }) +
  ev('content_block_delta', { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"note":"Cabin"}' } }) +
  ev('content_block_stop', { type: 'content_block_stop', index: 3 }) +
  ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } })

describe('Anthropic thinking', () => {
  it('asks current models for a summary of their thinking, and leaves older ones alone', async () => {
    for (const [model, thinks] of [
      ['claude-opus-5-5', true],
      ['claude-sonnet-4-6', true],
      ['claude-fable-5-2', true],
      ['claude-haiku-5-5', true],
      ['claude-haiku-4-5', false],
      ['claude-sonnet-4-5', false],
      ['claude-sonnet-4-20250514', false],
      ['gpt-4o', false],
    ] as const) {
      let body: Record<string, unknown> = {}
      const fetch: Fetch = async (_url, init) => {
        body = JSON.parse(init!.body as string)
        return sse([ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })])
      }
      await collect(anthropicProvider({ apiKey: 'k', fetch }).stream({ ...REQ, model }, signal()))
      expect(thinksAdaptively(model)).toBe(thinks)
      expect(body.thinking, model).toEqual(thinks ? { type: 'adaptive', display: 'summarized' } : undefined)
    }
  })

  it('streams the thinking and keeps every block, signed, to send back as it came', async () => {
    for (const size of [5, 100_000]) {
      const events = await collect(anthropicProvider({ apiKey: 'k', fetch: async () => pieces(THINKING_STREAM, size) }).stream(REQ, signal()))
      expect(events.flatMap((e) => (e.type === 'thinking' ? [e.delta] : [])).join('')).toBe('The cabin note has the dates.')
      expect(text(events)).toBe('Reading it.')
      const native = events.find((e) => e.type === 'native')
      expect(native).toEqual({
        type: 'native',
        turn: {
          provider: 'anthropic',
          content: [
            { type: 'thinking', thinking: 'The cabin note has the dates.', signature: 'sig-abc' },
            { type: 'redacted_thinking', data: 'opaque' },
            { type: 'text', text: 'Reading it.' },
            { type: 'tool_use', id: 'toolu_2', name: 'read_note', input: { note: 'Cabin' } },
          ],
        },
      })
    }
  })

  it('an answer without thinking has no record of its own', async () => {
    const events = await collect(anthropicProvider({ apiKey: 'k', fetch: async () => pieces(ANTHROPIC_STREAM, 50) }).stream(REQ, signal()))
    expect(events.some((e) => e.type === 'native')).toBe(false)
  })

  it('the runner sends the signed answer back with the tool results', async () => {
    const requests: unknown[] = []
    let call = 0
    const fetch: Fetch = async (_url, init) => {
      requests.push(JSON.parse(init!.body as string))
      return call++ === 0
        ? pieces(THINKING_STREAM, 100_000)
        : sse([
            ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } }),
            ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
          ])
    }
    const notes = fakeNotes({ 'Cabin.md': '# Cabin' })
    const turn = runTurn({
      provider: anthropicProvider({ apiKey: 'k', fetch }),
      model: 'claude-opus-5-5',
      system: '',
      messages: [{ role: 'user', text: 'dates?' }],
      tools: vaultTools(notes, new ProposalBook()),
      signal: signal(),
    })
    let r = await turn.next()
    while (!r.done) r = await turn.next()
    const second = requests[1] as { messages: { role: string; content: unknown }[] }
    expect(second.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'The cabin note has the dates.', signature: 'sig-abc' },
        { type: 'redacted_thinking', data: 'opaque' },
        { type: 'text', text: 'Reading it.' },
        { type: 'tool_use', id: 'toolu_2', name: 'read_note', input: { note: 'Cabin' } },
      ],
    })
    expect(second.messages[2]).toMatchObject({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_2' }] })
  })
})

describe('OpenAI-compatible provider', () => {
  it('streams text and puts tool calls back together from their pieces', async () => {
    for (const size of [1, 5, 33, 100_000]) {
      const events = await collect(openAiProvider({ apiKey: 'k', fetch: async () => pieces(OPENAI_STREAM, size) }).stream(REQ, signal()))
      expect(text(events)).toBe('Let me look. ☕')
      expect(events.filter((e) => e.type === 'tool_call').map((e) => e.type === 'tool_call' && e.call)).toEqual([
        { id: 'call_a', name: 'read_note', input: { note: 'Cabin' } },
        { id: 'call_b', name: 'search_notes', input: { query: 'cabin' } },
      ])
      expect(events.at(-1)).toEqual({ type: 'done', reason: 'tool_use' })
    }
  })

  it('uses the base URL, and sends no key to a local server that needs none', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const fetch: Fetch = async (url, init) => {
      seen.push({ url, init: init! })
      return url.endsWith('/models') ? new Response(JSON.stringify({ data: [{ id: 'qwen' }, { id: 'llama' }] })) : sse([chunk({ content: 'ok' }, 'stop'), data('[DONE]')])
    }
    const local = openAiProvider({ apiKey: '', baseUrl: 'http://localhost:11434/v1/', fetch })
    expect(await local.models!()).toEqual([
      { id: 'llama', label: 'llama' },
      { id: 'qwen', label: 'qwen' },
    ])
    const messages: ChatMessage[] = [
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: '', toolCalls: [{ id: 't1', name: 'read_note', input: { note: 'A' } }] },
      { role: 'tool', results: [{ id: 't1', name: 'read_note', output: 'text' }] },
    ]
    expect(await collect(local.stream({ ...REQ, messages }, signal()))).toEqual([
      { type: 'text', delta: 'ok' },
      { type: 'done', reason: 'end' },
    ])
    expect(seen.map((s) => s.url)).toEqual(['http://localhost:11434/v1/models', 'http://localhost:11434/v1/chat/completions'])
    expect(seen.every((s) => !('authorization' in (s.init.headers as object)))).toBe(true)
    const body = JSON.parse(seen[1]!.init.body as string)
    expect(body.messages).toEqual(openAiMessages('sys', messages))
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' })
    expect(body.messages[2]).toEqual({ role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_note', arguments: '{"note":"A"}' } }] })
    expect(body.messages[3]).toEqual({ role: 'tool', tool_call_id: 't1', content: 'text' })
    expect(body.tools[0]).toEqual({ type: 'function', function: { name: 'read_note', description: 'Read', parameters: { type: 'object' } } })

    await collect(openAiProvider({ apiKey: 'sk-1', fetch }).stream(REQ, signal()))
    expect(seen[2]!.url).toBe('https://api.openai.com/v1/chat/completions')
    expect((seen[2]!.init.headers as Record<string, string>).authorization).toBe('Bearer sk-1')
  })

  it('explains a refused key and an unknown model', async () => {
    const run = (status: number) => collect(openAiProvider({ apiKey: 'k', fetch: async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status }) }).stream(REQ, signal()))
    expect((await run(401))[0]).toMatchObject({ error: { code: 'bad_key' } })
    expect((await run(404))[0]).toMatchObject({ error: { code: 'model' } })
    expect((await run(429))[0]).toMatchObject({ error: { code: 'rate_limit' } })
  })
})

describe('proposed edits', () => {
  it('replaces text only when it appears exactly once', () => {
    expect(replaceOnce('a b c', 'b', 'x')).toEqual({ ok: true, text: 'a x c' })
    expect(replaceOnce('a b b', 'b', 'x').ok).toBe(false)
    expect(replaceOnce('a', 'z', 'x').ok).toBe(false)
    expect(replaceOnce('a', '', 'x').ok).toBe(false)
  })

  it('guards against a note that changed since', () => {
    const edit = { before: 'one', after: 'two' }
    expect(checkProposal(edit, 'one')).toBe('apply')
    expect(checkProposal(edit, 'one and more')).toBe('changed')
    expect(checkProposal(edit, null)).toBe('changed')
    expect(checkProposal(edit, 'two')).toBe('done')
    // A new note: fine while nothing is there, not once something is
    expect(checkProposal({ before: null, after: 'new' }, null)).toBe('apply')
    expect(checkProposal({ before: null, after: 'new' }, 'someone made it')).toBe('changed')
  })

  it('keeps one waiting change per note, against the note as it first was', () => {
    const book = new ProposalBook()
    const a = book.propose('A.md', 'one', 'two')!
    expect(book.overlay('A.md')).toBe('two')
    const b = book.propose('A.md', 'one', 'three')!
    expect(b).toEqual({ id: a.id, path: 'A.md', before: 'one', after: 'three' })
    expect(book.all().length).toBe(1)
    // Changing it back to how it was leaves nothing to accept
    expect(book.propose('A.md', 'one', 'one')).toBeNull()
    expect(book.pending('A.md')).toBeUndefined()
    const c = book.propose('B.md', null, 'new')!
    book.settle(c.id)
    expect(book.all()).toEqual([])
  })
})

function fakeNotes(files: Record<string, string>): NoteSource & { reads: string[] } {
  const reads: string[] = []
  const title = (p: string) => p.split('/').pop()!.replace(/\.md$/, '')
  return {
    reads,
    search: (q, limit) =>
      Object.keys(files)
        .filter((p) => files[p]!.toLowerCase().includes(q.toLowerCase()))
        .slice(0, limit)
        .map((path) => ({ path, title: title(path), snippet: files[path]!.slice(0, 20) })),
    list: (folder) =>
      Object.keys(files)
        .filter((p) => !folder || p.startsWith(`${folder}/`))
        .map((path) => ({ path, title: title(path), tags: [] })),
    resolve: (n) => (n in files ? n : (Object.keys(files).find((p) => title(p).toLowerCase() === n.toLowerCase()) ?? null)),
    backlinks: (path) =>
      Object.keys(files)
        .filter((p) => files[p]!.includes(`[[${title(path)}]]`))
        .map((p) => ({ path: p, title: title(p) })),
    read: async (p) => {
      reads.push(p)
      return files[p]!
    },
  }
}

describe('vault tools', () => {
  const files = { 'Projects/Cabin.md': '# Cabin\n\nBudget is 40k.\n', 'Home.md': 'See [[Cabin]].\n' }
  const tool = (name: string, book = new ProposalBook(), notes = fakeNotes(files)) => vaultTools(notes, book).find((t) => t.name === name)!

  it('searches, reads, lists and finds backlinks', async () => {
    expect(JSON.parse((await tool('search_notes').run({ query: 'budget' })).output)).toEqual([{ path: 'Projects/Cabin.md', title: 'Cabin', snippet: '# Cabin\n\nBudget is 4' }])
    expect((await tool('read_note').run({ note: 'cabin' })).output).toBe(files['Projects/Cabin.md'])
    expect(await tool('read_note').run({ note: 'Nope' })).toMatchObject({ isError: true })
    expect(JSON.parse((await tool('list_notes').run({ folder: 'Projects/' })).output)).toEqual([{ path: 'Projects/Cabin.md', title: 'Cabin', tags: [] }])
    expect(JSON.parse((await tool('backlinks').run({ note: 'Projects/Cabin.md' })).output)).toEqual([{ path: 'Home.md', title: 'Home' }])
    expect((await tool('components').run({ names: ['chart'] })).output).toContain('chart')
    expect((await tool('slides').run({})).output).toContain('slides: true')
  })

  it('makes a component: checked first, then proposed as its file', async () => {
    expect((await tool('make_component').run({})).output).toContain('data-hb-scroll')
    const book = new ProposalBook()
    const bad = await tool('propose_component', book).run({ name: 'quote', content: 'title: Quote\nkeys:\n  text: text\ntemplate: |\n  <p onclick="x()">{{text}}</p>\n' })
    expect(bad).toMatchObject({ isError: true })
    expect(bad.output).toMatch(/Nothing was proposed[\s\S]*"onclick" isn't allowed/)
    expect(book.all()).toEqual([])
    expect(await tool('propose_component', book).run({ name: 'chart', content: CAROUSEL_COMPONENT })).toMatchObject({ isError: true })
    const ok = await tool('propose_component', book).run({ name: 'carousel', content: CAROUSEL_COMPONENT })
    expect(ok.events).toEqual([{ type: 'proposed_edit', edit: { id: 'edit-1', path: '.hatch/components/carousel.yaml', before: null, after: CAROUSEL_COMPONENT } }])
    // Warnings block it too, so what lands is clean
    const warned = await tool('propose_component', book).run({
      name: 'quote',
      content: 'title: Quote\ndescription: A quote\nkeys:\n  text: text\n  by: text\nexample: |\n  text: Hi\ntemplate: |\n  <p>{{text}}</p>\n',
    })
    expect(warned.output).toMatch(/Nothing was proposed[\s\S]*"by" isn't used/)
    // It reads a component as it is now, with what's wrong with it
    const own = { ...fakeNotes(files), readComponent: async (n: string) => (n === 'quote' ? 'title: Quote\n' : null) }
    expect((await tool('read_component', book, own).run({ name: 'quote' })).output).toMatch(/^title: Quote\n[\s\S]*Problems to fix:/)
    expect(await tool('read_component', book, own).run({ name: 'nope' })).toMatchObject({ isError: true })
    // The pictures it can show
    const withPictures = { ...fakeNotes(files), pictures: (folder?: string) => ['Projects/Cabin.assets/porch.png', 'x.png'].filter((p) => !folder || p.startsWith(`${folder}/`)) }
    expect((await tool('list_pictures', book, withPictures).run({ folder: 'Projects/Cabin.assets' })).output).toBe('Projects/Cabin.assets/porch.png')
    expect(tool('list_pictures')).toBeUndefined()
  })

  it('a change is proposed, never written, and the model reads its own change back', async () => {
    const book = new ProposalBook()
    const r = await tool('propose_edit', book).run({ note: 'Cabin', find: '40k', replace: '45k' })
    expect(r.events).toEqual([{ type: 'proposed_edit', edit: { id: 'edit-1', path: 'Projects/Cabin.md', before: files['Projects/Cabin.md'], after: '# Cabin\n\nBudget is 45k.\n' } }])
    expect(files['Projects/Cabin.md']).toContain('40k')
    expect((await tool('read_note', book).run({ note: 'Cabin' })).output).toContain('45k')
    // A second change builds on the first, and the diff is still against the real note
    const again = await tool('propose_edit', book).run({ note: 'Cabin', find: '45k', replace: '50k' })
    expect(again.events![0]).toMatchObject({ edit: { id: 'edit-1', before: files['Projects/Cabin.md'], after: '# Cabin\n\nBudget is 50k.\n' } })
    expect(await tool('propose_edit', book).run({ note: 'Cabin', find: 'not there', replace: 'x' })).toMatchObject({ isError: true })
    expect((await tool('propose_edit', book).run({ note: 'Cabin', content: 'All new\n' })).events![0]).toMatchObject({ edit: { after: 'All new\n' } })
  })

  it('a new note is proposed inside the vault only', async () => {
    const book = new ProposalBook()
    expect((await tool('propose_note', book).run({ path: 'Projects/Shed', content: '# Shed\n' })).events).toEqual([
      { type: 'proposed_edit', edit: { id: 'edit-1', path: 'Projects/Shed.md', before: null, after: '# Shed\n' } },
    ])
    expect(await tool('propose_note', book).run({ path: 'Projects/Cabin.md', content: 'x' })).toMatchObject({ isError: true })
    for (const bad of ['../outside.md', '.hatch/plugins/x.md', '/etc/../..', '']) expect(await tool('propose_note', book).run({ path: bad, content: 'x' }), bad).toMatchObject({ isError: true })
    expect(notePath('a\\b')).toBe('a/b.md')
  })

  it('a collection is proposed as a .base file, and only when Hatch can read it', async () => {
    const book = new ProposalBook()
    const good =
      'filters:\n  and:\n    - file.inFolder("Projects/Cabin")\n    - file.ext == "md"\nviews:\n  - type: board\n    name: Tasks\n    groupBy:\n      property: status\n      direction: ASC\n'
    expect((await tool('propose_note', book).run({ path: 'Projects/Cabin/Tasks.base', content: good })).events![0]).toMatchObject({ edit: { path: 'Projects/Cabin/Tasks.base', before: null } })
    const bad = async (content: string) => (await tool('propose_note', new ProposalBook()).run({ path: 'Tasks.base', content })).output
    expect(await bad('views:\n  - type: board\n    name: B\n')).toMatch(/needs groupBy/)
    expect(await bad('views:\n  - type: kanban\n')).toMatch(/not a view type/)
    expect(await bad('filters:\n  and:\n    - status ==\nviews:\n  - type: table\n')).toMatch(/would not work/)
    expect(await bad('filters: [1\n')).toMatch(/would not work/)
    expect(await tool('propose_note', new ProposalBook(), { ...fakeNotes(files), exists: (p) => p === 'Tasks.base' }).run({ path: 'Tasks.base', content: good })).toMatchObject({ isError: true })
    for (const p of ['../x.base', '.hatch/x.base']) expect(await tool('propose_note', new ProposalBook()).run({ path: p, content: good }), p).toMatchObject({ isError: true })
    // A base block in a note is checked the same way
    const note = (block: string) => tool('propose_note', new ProposalBook()).run({ path: 'Plan.md', content: `# Plan\n\n\`\`\`base\n${block}\`\`\`\n` })
    expect((await note(good)).isError).toBeFalsy()
    expect(await note('views:\n  - type: calendar\n    name: C\n')).toMatchObject({ isError: true })
    expect((await tool('collections').run({})).output).toContain('file.inFolder')
    expect(describeCall({ id: '1', name: 'propose_note', input: { path: 'A/B.base' } })).toBe('Proposed a new collection A/B.base')
  })

  it('describes each call in a line', () => {
    expect(describeCall({ id: '1', name: 'read_note', input: { note: 'Projects/Cabin.md' } })).toBe('Read Projects/Cabin.md')
    expect(describeCall({ id: '1', name: 'search_notes', input: { query: 'cabin' } })).toBe('Searched for cabin')
    expect(describeCall({ id: '1', name: 'propose_edit', input: { note: 'Cabin' } })).toBe('Proposed a change to Cabin')
    // While it runs, the same line in the present
    expect(describeCall({ id: '1', name: 'read_note', input: { note: 'Cabin' } }, true)).toBe('Reading Cabin')
    expect(describeCall({ id: '1', name: 'search_notes', input: { query: 'cabin' } }, true)).toBe('Searching for cabin')
  })
})

/** A provider that plays back scripted model calls, and records what it was sent */
function scripted(steps: StreamEvent[][]): ChatProvider & { requests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  return {
    id: 'scripted',
    kind: 'model',
    requests,
    async *stream(req) {
      requests.push(req)
      yield* steps[requests.length - 1] ?? [{ type: 'done', reason: 'end' }]
    },
  }
}
async function run(gen: AsyncGenerator<StreamEvent, ChatMessage[]>) {
  const events: StreamEvent[] = []
  for (;;) {
    const r = await gen.next()
    if (r.done) return { events, added: r.value }
    events.push(r.value)
  }
}

describe('the runner', () => {
  const files = { 'Projects/Cabin.md': 'Budget is 40k.\n' }

  it('runs the tools the model asks for and hands the results back, until it answers', async () => {
    const book = new ProposalBook()
    const provider = scripted([
      [
        { type: 'text', delta: 'Looking. ' },
        { type: 'tool_call', call: { id: 'a', name: 'read_note', input: { note: 'Cabin' } } },
        { type: 'done', reason: 'tool_use' },
      ],
      [
        { type: 'tool_call', call: { id: 'b', name: 'propose_edit', input: { note: 'Cabin', find: '40k', replace: '45k' } } },
        { type: 'tool_call', call: { id: 'c', name: 'nope', input: {} } },
        { type: 'done', reason: 'tool_use' },
      ],
      [
        { type: 'text', delta: 'I proposed 45k.' },
        { type: 'done', reason: 'end' },
      ],
    ])
    const messages: ChatMessage[] = [{ role: 'user', text: 'Raise the budget' }]
    const { events, added } = await run(runTurn({ provider, model: 'm', system: 's', messages, tools: vaultTools(fakeNotes(files), book), signal: signal() }))
    expect(events.map((e) => e.type)).toEqual(['text', 'tool_call', 'used', 'tool_result', 'tool_call', 'tool_call', 'proposed_edit', 'tool_result', 'tool_result', 'text', 'done'])
    // The note it read, by its path
    expect(events.find((e) => e.type === 'used')).toEqual({ type: 'used', paths: ['Projects/Cabin.md'] })
    expect(added).toEqual([
      { role: 'assistant', text: 'Looking. ', toolCalls: [{ id: 'a', name: 'read_note', input: { note: 'Cabin' } }] },
      { role: 'tool', results: [{ id: 'a', name: 'read_note', output: 'Budget is 40k.\n' }] },
      { role: 'assistant', text: '', toolCalls: [expect.objectContaining({ id: 'b' }), expect.objectContaining({ id: 'c' })] },
      { role: 'tool', results: [expect.objectContaining({ id: 'b', output: expect.stringContaining('Proposed') }), { id: 'c', name: 'nope', output: 'There is no tool called nope.', isError: true }] },
      { role: 'assistant', text: 'I proposed 45k.' },
    ])
    // Each call got the transcript so far, and the tools
    expect(provider.requests.map((r) => r.messages.length)).toEqual([1, 3, 5])
    expect(provider.requests[0]!.tools.map((t) => t.name)).toContain('propose_edit')
    expect(book.pending('Projects/Cabin.md')?.after).toBe('Budget is 45k.\n')
  })

  it('stops after too many rounds', async () => {
    const loop: StreamEvent[] = [
      { type: 'tool_call', call: { id: 'a', name: 'list_notes', input: {} } },
      { type: 'done', reason: 'tool_use' },
    ]
    const { events } = await run(
      runTurn({ provider: scripted([loop, loop, loop]), model: 'm', system: '', messages: [], tools: vaultTools(fakeNotes(files), new ProposalBook()), signal: signal(), maxSteps: 3 }),
    )
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'steps' } })
  })

  it('keeps what was said before a stop, and drops tool calls nobody answered', async () => {
    const stop = new AbortController()
    const provider: ChatProvider = {
      id: 'p',
      kind: 'model',
      async *stream() {
        yield { type: 'text', delta: 'Half an ans' }
        yield { type: 'tool_call', call: { id: 'a', name: 'read_note', input: {} } }
        stop.abort()
        yield { type: 'done', reason: 'stopped' }
      },
    }
    const { events, added } = await run(runTurn({ provider, model: 'm', system: '', messages: [], tools: [], signal: stop.signal }))
    expect(events.at(-1)).toEqual({ type: 'done', reason: 'stopped' })
    expect(added).toEqual([{ role: 'assistant', text: 'Half an ans' }])
  })

  it('ends on an error without asking again', async () => {
    const provider = scripted([[{ type: 'error', error: { code: 'bad_key', message: 'x' } }]])
    const { events, added } = await run(runTurn({ provider, model: 'm', system: '', messages: [], tools: [], signal: signal() }))
    expect(events).toEqual([{ type: 'error', error: { code: 'bad_key', message: 'x' } }])
    expect(added).toEqual([])
    expect(provider.requests.length).toBe(1)
  })

  it('passes an agent straight through: it runs its own tools', async () => {
    const provider: ChatProvider = {
      id: 'agent:x',
      kind: 'agent',
      async *stream(req) {
        expect(req.tools).toEqual([])
        yield { type: 'tool_call', call: { id: 't', name: 'read', input: {} }, label: 'Read Cabin.md' }
        yield { type: 'tool_result', result: { id: 't', name: 'read', output: '' } }
        yield { type: 'text', delta: 'Done.' }
        yield { type: 'done', reason: 'end' }
      },
    }
    const { events, added } = await run(
      runTurn({ provider, model: '', system: '', messages: [{ role: 'user', text: 'x' }], tools: vaultTools(fakeNotes(files), new ProposalBook()), signal: signal() }),
    )
    expect(events.map((e) => e.type)).toEqual(['tool_call', 'tool_result', 'text', 'done'])
    expect(added).toEqual([{ role: 'assistant', text: 'Done.' }])
  })
})

describe('review fixes', () => {
  it('a reopened conversation numbers new changes after its waiting ones', () => {
    const book = new ProposalBook()
    book.restore([{ id: 'edit-3', path: 'A.md', before: 'a', after: 'b' }])
    expect(book.overlay('A.md')).toBe('b')
    expect(book.propose('B.md', 'x', 'y')?.id).toBe('edit-4')
  })

  it('takes the key, and anything shaped like one, out of what a service said', () => {
    expect(redact('bad key abcd1234 here', 'abcd1234')).toBe('bad key [key] here')
    expect(redact('Incorrect API key sk-proj-AbC123xyz_789')).toBe('Incorrect API key [key]')
    expect(httpError('OpenAI', 400, 'key mykey-123 is wrong', 'mykey-123').message).not.toContain('mykey-123')
  })
})
