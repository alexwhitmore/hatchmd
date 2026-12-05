import { afterEach, describe, expect, it } from 'vitest'
import { hasWebMcp, MAX_OUTPUT, registerTools, toOutput, type WebMcpTool } from './index.ts'

type Registered = { name: string; annotations: Record<string, boolean>; execute(input: unknown): Promise<string> }

/** A stand-in for Chrome's document.modelContext: tools by name, gone when their signal aborts */
function fakeBrowser(failOn?: string) {
  const tools = new Map<string, Registered>()
  const mc = {
    registerTool(tool: Registered, opts?: { signal?: AbortSignal }) {
      if (tool.name === failOn) throw new Error('refused')
      if (tools.has(tool.name)) throw Object.assign(new Error('Duplicate tool name'), { name: 'InvalidStateError' })
      tools.set(tool.name, tool)
      opts?.signal?.addEventListener('abort', () => tools.delete(tool.name))
    },
  }
  ;(globalThis as { document?: unknown }).document = { modelContext: mc }
  return tools
}

afterEach(() => {
  delete (globalThis as { document?: unknown }).document
})

const echo: WebMcpTool<{ text?: string }> = {
  name: 'echo',
  description: 'Say it back',
  annotations: { readOnlyHint: true },
  execute: ({ text }) => `got ${text}`,
}

describe('registerTools', () => {
  it('does nothing without WebMCP', async () => {
    expect(hasWebMcp()).toBe(false)
    const stop = await registerTools([echo])
    stop()
  })

  it('registers, runs and takes back', async () => {
    const tools = fakeBrowser()
    const stop = await registerTools([echo, { name: 'count', description: 'A number', execute: () => ({ n: 3 }) }])
    expect([...tools.keys()]).toEqual(['echo', 'count'])
    expect(tools.get('echo')!.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: false, consequentialHint: false })
    expect(await tools.get('echo')!.execute({ text: 'hi' })).toBe('got hi')
    // An old Chrome passed the input as a JSON string
    expect(await tools.get('echo')!.execute('{"text":"yo"}')).toBe('got yo')
    expect(await tools.get('count')!.execute({})).toBe('{"n":3}')
    stop()
    expect(tools.size).toBe(0)
  })

  it('adds all or none', async () => {
    const tools = fakeBrowser('bad')
    await expect(registerTools([echo, { ...echo, name: 'bad' }])).rejects.toThrow('refused')
    expect(tools.size).toBe(0)
    await expect(registerTools([echo, echo])).rejects.toThrow('Two tools')
    await expect(registerTools([{ ...echo, name: 'has space' }])).rejects.toThrow('not a tool name')
  })

  it('says which name another script on the page took', async () => {
    const tools = fakeBrowser()
    // UI SDK's components register these three on the same page
    const ui = await registerTools([{ ...echo, name: 'snapshot' }])
    await expect(registerTools([echo, { ...echo, name: 'snapshot' }])).rejects.toThrow('already has a tool named "snapshot", so none of these tools were added. UI SDK')
    expect([...tools.keys()]).toEqual(['snapshot'])
    await expect(
      registerTools([
        { ...echo, name: 'echo' },
        { ...echo, name: 'echo2' },
      ]),
    ).resolves.toBeTypeOf('function')
    ui()
  })

  it('asks allow first and reports each call', async () => {
    const tools = fakeBrowser()
    const calls: string[] = []
    await registerTools([echo], { allow: (c) => c.input.text !== 'no', onCall: (c, r) => calls.push(`${c.name}:${r.ok}`) })
    expect(await tools.get('echo')!.execute({ text: 'yes' })).toBe('got yes')
    expect(await tools.get('echo')!.execute({ text: 'no' })).toBe('Error: the page did not allow echo this time')
    expect(calls).toEqual(['echo:true', 'echo:false'])
  })

  it('answers a thrown error with its message', async () => {
    const tools = fakeBrowser()
    await registerTools([
      {
        name: 'boom',
        description: 'Fails',
        execute: () => {
          throw new Error('No note called "x". Use search_notes')
        },
      },
    ])
    expect(await tools.get('boom')!.execute({})).toBe('Error: No note called "x". Use search_notes')
  })
})

describe('registering again', () => {
  it('a batch aborted while being added makes way for the next with the same names', async () => {
    const tools = fakeBrowser()
    const first = new AbortController()
    const a = registerTools([echo, { ...echo, name: 'two' }], { signal: first.signal })
    // The next batch comes before the first finished, as a quick redraw does
    first.abort()
    const b = registerTools([echo, { ...echo, name: 'two' }])
    await a
    const stop = await b
    expect([...tools.keys()].toSorted()).toEqual(['echo', 'two'])
    stop()
    expect(tools.size).toBe(0)
  })

  it('an aborted signal registers nothing', async () => {
    const tools = fakeBrowser()
    await registerTools([echo], { signal: AbortSignal.abort() })
    expect(tools.size).toBe(0)
  })
})

describe('toOutput', () => {
  it('cuts long answers and fills empty ones', () => {
    expect(toOutput(undefined)).toBe('Done')
    expect(toOutput('x'.repeat(MAX_OUTPUT + 5))).toContain('cut off')
  })
})
