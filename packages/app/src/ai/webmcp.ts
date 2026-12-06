import { notePath, ProposalBook, replaceOnce, type Tool } from '@hatch/ai'
import { registerTools, type ToolAnnotations, type WebMcpTool } from '@hatch/webmcp'
import { appCommands } from '../commands.ts'
import type { Store } from '../store.ts'
import { vaultTools } from './runtime.ts'
import { noteSource } from './chat.ts'
import { WEBMCP_CHANGED, WEBMCP_SETTING } from './webmcpSetting.ts'

/**
 * Hatch's tools for the AI built into the browser (WebMCP). The browser's
 * agent reads and searches notes, opens them, writes and edits them, runs
 * commands and calls plugins' tools directly, instead of reading screenshots
 * and clicking. Loaded only in a browser that has WebMCP (see App.tsx), and
 * only while Settings, Privacy allows it. See docs/webmcp.md.
 *
 * Every change goes through `store.applyProposal`, like an accepted chat
 * change: the open note takes it as an edit undo can take back, and History
 * keeps the version before.
 */

/** What History calls a change the browser's agent made */
const LABEL = 'Browser agent'

/**
 * The commands the agent may run: ones that show something, make something new, or change a
 * note in a way undo takes back. Left out: anything that sends, publishes, exports a file,
 * imports, unlocks, switches vaults or accounts, and plugins' commands (plugins give the agent
 * tools of their own). A new command is left out until it's added here
 */
const FOR_AGENTS = new Set([
  'app:new',
  'app:new-canvas',
  'app:new-base',
  'app:board',
  'app:search',
  'app:sidebar',
  'app:focus-tree',
  'app:outline',
  'app:chat',
  'app:new-chat',
  'app:settings',
  'app:dark',
  'app:themes',
  'app:new-from-template',
  'app:template-gallery',
  'app:insert-template',
  'app:present',
  'app:make-deck',
  'app:plugins',
  'app:back',
  'app:forward',
  'note:duplicate',
  'note:move',
  'note:fold',
  'note:unfold',
  'note:fold-all',
  'note:unfold-all',
  'block:move-up',
  'block:move-down',
  'block:duplicate',
  'block:delete',
  'sessions:board',
  'sessions:all',
  'sessions:corrections',
  'sessions:usage',
])

const READS: ToolAnnotations = { readOnlyHint: true, untrustedContentHint: true }
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** One of the chat's own tools, as a WebMCP tool. Its errors throw, so the agent sees a tool error */
function fromChat(t: Tool, annotations: ToolAnnotations): WebMcpTool {
  return {
    name: t.name,
    description: t.description,
    inputSchema: t.parameters,
    annotations,
    execute: async (input) => {
      const r = await t.run(input)
      if (r.isError) throw new Error(r.output)
      return r.output
    },
  }
}

/** The palette's commands that work now and the agent may run */
function commands(store: Store): { id: string; title: string; run(): unknown }[] {
  return appCommands(store)
    .filter((c) => FOR_AGENTS.has(c.id) && (!c.when || c.when()))
    .map((c) => ({ id: c.id, title: c.title, run: c.run }))
}

/** The tools, for the vault open now */
function hatchTools(store: Store): WebMcpTool[] {
  const notes = noteSource(store)
  // Reading only: nothing is ever proposed into it
  const chat = new Map(vaultTools(notes, new ProposalBook()).map((t) => [t.name, t]))
  const reads = ['about_hatch', 'search_notes', 'read_note', 'list_notes', 'backlinks'].flatMap((n) => (chat.has(n) ? [fromChat(chat.get(n)!, READS)] : []))
  const find = (note: unknown) => {
    const path = notes.resolve(str(note))
    if (!path) throw new Error(`No note called "${str(note)}". Use search_notes to find it.`)
    return path
  }
  const write = async (path: string, before: string | null, after: string) => {
    const r = await store.applyProposal({ path, before, after }, LABEL)
    if (r === 'changed') throw new Error(`${path} changed while you were writing. Read it again and redo the change.`)
  }
  const tools: WebMcpTool[] = [
    ...reads,
    {
      name: 'get_open_note',
      description: 'The note open on screen now: its path, its Markdown, and the text the person has selected, if any. Start here when the person says "this note" or "this".',
      annotations: READS,
      execute: async () => {
        const active = store.state.activePath
        // Only a note the other tools could read too: not a hidden file, not a canvas or a view
        const path = active ? notes.resolve(active) : null
        if (!path || path !== active) return { path: null, text: null, selection: '' }
        const view = store.editor?.view
        const sel = view?.state.selection
        const selection = view && sel && !sel.empty ? view.state.doc.textBetween(sel.from, sel.to, '\n') : ''
        return { path, text: await store.currentText(path), selection }
      },
    },
    {
      name: 'open_note',
      description: 'Show a note on screen, by path ("Projects/Cabin.md") or by name ("Cabin").',
      inputSchema: { type: 'object', properties: { note: { type: 'string', description: 'Path or name of the note' } }, required: ['note'] },
      execute: ({ note }) => {
        const path = find(note)
        store.open(path)
        return `Opened ${path}`
      },
    },
    {
      name: 'create_note',
      description: 'Make a new note with this Markdown, and open it. Search first so you do not make one that already exists. Link other notes with [[Note name]].',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Where it goes, like "Projects/Porch plan.md"' },
          content: { type: 'string', description: 'The Markdown of the note' },
        },
        required: ['path', 'content'],
      },
      execute: async ({ path: raw, content }) => {
        const path = notePath(str(raw))
        if (!path) throw new Error('That is not a place a note can go. Give a path inside the vault, like "Projects/Porch plan.md".')
        if (notes.exists?.(path)) throw new Error(`${path} already exists. Use edit_note to change it.`)
        await write(path, null, str(content))
        store.open(path)
        return `Made ${path} and opened it`
      },
    },
    {
      name: 'edit_note',
      description:
        'Change a note in one of three ways: `find` (text that appears exactly once in the note) and `replace`, or `append` to add to the end, or `content` to rewrite it all. The person can undo it, and History keeps the version before.',
      inputSchema: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'Path or name of the note' },
          find: { type: 'string', description: 'Exact text to replace. Must appear exactly once' },
          replace: { type: 'string', description: 'The text to put in its place' },
          append: { type: 'string', description: 'Markdown to add at the end of the note' },
          content: { type: 'string', description: 'The whole new Markdown of the note' },
        },
        required: ['note'],
      },
      execute: async ({ note, find: f, replace, append, content }) => {
        const ways = [typeof content === 'string', typeof append === 'string', typeof f === 'string'].filter(Boolean).length
        if (ways !== 1) throw new Error('Give one of: find and replace, append, or content.')
        const path = find(note)
        const before = await store.currentText(path)
        if (before === null) throw new Error(`Could not read ${path}.`)
        let after: string
        if (typeof content === 'string') after = content
        else if (typeof append === 'string') {
          const kept = before.replace(/\n*$/, '')
          after = `${kept ? `${kept}\n\n` : ''}${append.replace(/^\n+/, '').replace(/\n*$/, '')}\n`
        } else {
          const done = replaceOnce(before, str(f), str(replace))
          if (!done.ok) throw new Error(done.reason)
          after = done.text
        }
        if (after === before) return 'That leaves the note as it is.'
        await write(path, before, after)
        return `Changed ${path}`
      },
    },
    {
      name: 'list_commands',
      description: "Hatch's commands that work right now (what the command palette lists), with ids for run_command. Optionally only those whose title has these words.",
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words in the title, like "theme" or "slides"' } } },
      annotations: { readOnlyHint: true },
      execute: ({ query }) => {
        const q = str(query).trim().toLowerCase()
        return commands(store)
          .filter((c) => !q || c.title.toLowerCase().includes(q))
          .map(({ id, title }) => ({ id, title }))
      },
    },
    {
      name: 'run_command',
      description: 'Run one of the commands list_commands gives, by its id, like the person picking it in the command palette.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The command id, like "app:outline"' } }, required: ['id'] },
      execute: async ({ id }) => {
        const cmd = commands(store).find((c) => c.id === str(id))
        if (!cmd) throw new Error(`There is no command "${str(id)}" right now. Call list_commands.`)
        await cmd.run()
        return `Ran "${cmd.title}"`
      },
    },
  ]
  // Plugins' tools (the ones the AI chat gets), under the same names: "<plugin>__<tool>"
  // What a plugin hands back is the plugin's and people's text, so the agent treats it as data
  for (const t of store.plugins.agentTools.all())
    tools.push({
      name: t.id,
      description: t.description.slice(0, 1000),
      inputSchema: t.parameters,
      annotations: { untrustedContentHint: true },
      execute: (input) => t.run(input as Parameters<typeof t.run>[0]),
    })
  return tools
}

/**
 * Give the browser's agent Hatch's tools, and keep them current as plugins
 * come and go. Returns a function that takes them all back
 */
export function startWebMcp(store: Store): () => void {
  // The batch registered now. Aborting it takes its tools back at once, even mid-registration,
  // so the next batch, with the same names, never collides with it
  let batch = new AbortController()
  let queued = false
  const register = () => {
    queued = false
    batch.abort()
    batch = new AbortController()
    if (!store.state.vault || !store.platform.settings.get<boolean>(WEBMCP_SETTING, true)) return
    registerTools(hatchTools(store), { signal: batch.signal }).catch((e: unknown) => console.warn('Hatch could not give the browser its tools', e))
  }
  // Plugins add their tools one at a time as they start: register once for the lot
  const refresh = () => {
    if (queued) return
    queued = true
    queueMicrotask(register)
  }
  // The switch in another tab of this app: the setting is shared, so follow it here too
  const fromOtherTab = (e: StorageEvent) => {
    if (e.key?.endsWith(`:${WEBMCP_SETTING}`)) refresh()
  }
  register()
  const offPlugins = store.plugins.agentTools.subscribe(refresh)
  addEventListener(WEBMCP_CHANGED, refresh)
  addEventListener('storage', fromOtherTab)
  return () => {
    queued = true
    batch.abort()
    offPlugins()
    removeEventListener(WEBMCP_CHANGED, refresh)
    removeEventListener('storage', fromOtherTab)
  }
}
