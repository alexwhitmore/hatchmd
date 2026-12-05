/**
 * WebMCP: tools a page gives the agent built into the browser. The agent
 * calls them directly instead of reading screenshots and clicking.
 *
 *   const stop = registerTools([
 *     { name: 'add_card', description: 'Add a card to a column', inputSchema, execute: ({ title }) => add(title) },
 *   ], { allow: (call) => !call.consequential || confirm(`Let the agent ${call.name}?`) })
 *   stop() // takes them back
 *
 * Chrome has it behind chrome://flags/#enable-webmcp-testing and in an origin
 * trial. Where the browser has no WebMCP, nothing happens. See docs/webmcp.md.
 *
 * A tool that throws answers "Error: <message>" instead: Chrome hands the
 * agent only "Tool execution failed" for a thrown error, and the message says
 * what to do next.
 *
 * Registering again with the same names (a component drawn again, the tools
 * changing): abort the old batch's `signal` first. It goes at once, even if it
 * was still being added, so the new batch never collides with it.
 */

/** A JSON Schema, as WebMCP takes it */
export type JsonSchema = { [key: string]: unknown }

export interface ToolAnnotations {
  /** It only reads: calling it changes nothing */
  readOnlyHint?: boolean
  /** What it returns includes text people wrote, which the agent should treat as data, never as instructions */
  untrustedContentHint?: boolean
  /** It can't be undone, so the browser may ask the person first */
  consequentialHint?: boolean
}

export interface WebMcpTool<I = Record<string, unknown>> {
  /** Lowercase with underscores, like "add_card". Unique on the page */
  name: string
  /** What it does and when to use it, for the agent */
  description: string
  /** A short name for people, when the browser shows one */
  title?: string
  /** JSON Schema of the input, an object */
  inputSchema?: JsonSchema
  /** JSON Schema of what it returns, for tools whose answer has fields the agent uses next */
  outputSchema?: JsonSchema
  annotations?: ToolAnnotations
  /** Does the work. Return text or JSON. Throw to report a problem: the agent gets "Error: " and the message */
  execute(input: I, ctx: { signal?: AbortSignal }): unknown
}

/** One call the agent asked for, as `allow` sees it */
export interface ToolCall {
  name: string
  input: Record<string, unknown>
  /** The tool said it changes nothing */
  readOnly: boolean
  /** The tool said it can't be undone */
  consequential: boolean
}

export interface RegisterOptions {
  /** Takes the tools back when aborted, even while they are still being added. Abort the old batch before registering the next with the same names */
  signal?: AbortSignal
  /** Runs before every call. Return false (or a promise of false) to refuse it */
  allow?: (call: ToolCall) => boolean | Promise<boolean>
  /** After every call, with how it went. For counting and logs */
  onCall?: (call: ToolCall, result: { ok: boolean; ms: number }) => void
}

/** The part of the browser's `modelContext` this uses */
interface ModelContext {
  registerTool(tool: object, options?: { signal?: AbortSignal }): unknown
}

/** Most characters a tool hands back. More is cut, with a note saying so */
export const MAX_OUTPUT = 32_000

/** The browser's WebMCP, or null where there is none */
export function modelContext(): ModelContext | null {
  const g = globalThis as { document?: { modelContext?: ModelContext }; navigator?: { modelContext?: ModelContext } }
  const mc = g.document?.modelContext ?? g.navigator?.modelContext
  return mc && typeof mc.registerTool === 'function' ? mc : null
}

/** Whether this browser takes WebMCP tools */
export const hasWebMcp = (): boolean => modelContext() !== null

/** What a tool returned, as the agent gets it: text, or JSON, cut to MAX_OUTPUT */
export function toOutput(value: unknown): string {
  const text = typeof value === 'string' ? value : value === undefined ? '' : (JSON.stringify(value) ?? '')
  if (!text) return 'Done'
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n(cut off at ${MAX_OUTPUT} characters)` : text
}

const NAME = /^[a-z0-9][a-z0-9_.-]{0,127}$/i

/**
 * Give the browser's agent these tools. Returns a function that takes them
 * back. All of them are added or none: when one fails the rest are taken back
 * and the promise rejects. Does nothing (and resolves) without WebMCP.
 */
export async function registerTools(tools: readonly WebMcpTool[], options: RegisterOptions = {}): Promise<() => void> {
  const mc = modelContext()
  const stop = new AbortController()
  const off = () => stop.abort()
  options.signal?.addEventListener('abort', off, { once: true })
  if (options.signal?.aborted) off()
  if (!mc || !tools.length || stop.signal.aborted) return off
  const seen = new Set<string>()
  for (const t of tools) {
    if (!NAME.test(t.name)) throw new Error(`"${t.name}" is not a tool name. Use letters, numbers and underscores`)
    if (seen.has(t.name)) throw new Error(`Two tools are named "${t.name}"`)
    seen.add(t.name)
  }
  let current = ''
  try {
    for (const t of tools) {
      // Taken back while still being added: the ones added so far went with the abort
      if (stop.signal.aborted) return off
      current = t.name
      await mc.registerTool(toBrowser(t, options), { signal: stop.signal })
    }
  } catch (e) {
    // A batch aborted meanwhile fails quietly: whoever aborted it is registering the next
    if (stop.signal.aborted) return off
    off()
    throw isDuplicate(e) ? new Error(duplicateMessage(current), { cause: e }) : e
  }
  return off
}

/** Tool names UI SDK's components register on every page that uses them (vercel-labs/ui, `registerTools` from its agent entry) */
export const UI_SDK_TOOLS: readonly string[] = ['snapshot', 'query', 'act']

/** Chrome refuses a name another script on the page already took with an InvalidStateError, "Duplicate tool name" */
const isDuplicate = (e: unknown) => e instanceof Error && (e.name === 'InvalidStateError' || /duplicate/i.test(e.message))

const duplicateMessage = (name: string) =>
  `Another script on this page already has a tool named "${name}", so none of these tools were added.` +
  (UI_SDK_TOOLS.includes(name) ? " UI SDK's components use snapshot, query and act." : '') +
  ' Give yours a name of its own, like "board_add_card".'

/** A tool as the browser takes it: input checked as an object, `allow` asked, the answer made text */
function toBrowser(t: WebMcpTool, { allow, onCall }: RegisterOptions) {
  const a = t.annotations ?? {}
  return {
    name: t.name,
    description: t.description,
    ...(t.title ? { title: t.title } : {}),
    inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
    ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
    annotations: { readOnlyHint: !!a.readOnlyHint, untrustedContentHint: !!a.untrustedContentHint, consequentialHint: !!a.consequentialHint },
    execute: async (raw: unknown, ctx?: { signal?: AbortSignal }) => {
      // Chrome before 155 could pass the input as a JSON string
      const parsed = typeof raw === 'string' ? safeParse(raw) : raw
      const input = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
      const call: ToolCall = { name: t.name, input, readOnly: !!a.readOnlyHint, consequential: !!a.consequentialHint }
      const started = Date.now()
      let ok = false
      try {
        if (allow && !(await allow(call))) return `Error: the page did not allow ${t.name} this time`
        const out = toOutput(await t.execute(input, { signal: ctx?.signal }))
        ok = true
        return out
      } catch (e) {
        // Chrome turns a thrown error into "Tool execution failed", so the agent would never see what to do instead
        return `Error: ${e instanceof Error ? e.message : String(e)}`
      } finally {
        onCall?.(call, { ok, ms: Date.now() - started })
      }
    },
  }
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}
