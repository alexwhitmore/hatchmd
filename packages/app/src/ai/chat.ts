import { pluginAgent } from './pluginTools.ts'
import { type AgentStatus, type ChatError, type ChatMessage, type ChatProvider, type NoteSource, ProposalBook, type StreamEvent } from '@hatch/ai'
import { COMPONENTS_DIR } from '@hatch/blocks'
import { confirmedDate, hiddenFromAgents, isHiddenPath, isImagePath, staleNote } from '@hatch/vault'
import { createApi } from '@hatch/api'
import type { Store } from '../store.ts'
import { askView } from '../sheets/asked.ts'
import { sheetText } from '../sheets/sheetText.ts'
import { type AccountSide, AiConfig, type KeyProvider, PROVIDER_NAMES, type ProviderId } from './config.ts'
import { type ChatItem, type ContextChip, type Conversation, ConversationStore, type ConversationSummary } from './conversations.ts'

/**
 * What runs a turn: the tools, the guides they hand out, the agent bridge. It
 * loads with the first message, not with the app: most sessions never send one
 */
let runtime: typeof import('./runtime.ts') | undefined
const loadRuntime = async () => (runtime ??= await import('./runtime.ts'))

/** Full id of the chat panel, for `store.togglePanel` */
export const CHAT_PANEL = 'ai:chat'

export interface ChatState {
  id: string
  title: string
  items: ChatItem[]
  /** An answer is on its way */
  busy: boolean
  /** Earlier conversations in this vault, newest first */
  history: ConversationSummary[]
  /** The open note goes along with the next message */
  withNote: boolean
  /** Notes added with @ */
  mentions: string[]
  /** The selection in the open note was taken off the next message */
  selectionOff: boolean
  /** The message being edited. Sending puts the new one in its place */
  editing: string | null
  /** Text to start the message box with, and a count that goes up each time it's set */
  draft: { text: string; n: number } | null
  /** Pictures attached to the next message, saved in the vault already (their paths) */
  pictures: string[]
  /** A saved chat named in the address is being read. The panel shows nothing until it is there, never the empty start */
  resuming?: boolean
}

/** How much of a note goes along with a message */
const NOTE_LIMIT = 24_000
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

/** The caret is on the first line of the draft (`up`) or the last, with nothing selected. Always so for one line */
export function atDraftEdge(box: { value: string; selectionStart: number; selectionEnd: number }, up: boolean): boolean {
  if (box.selectionStart !== box.selectionEnd) return false
  return up ? !box.value.slice(0, box.selectionStart).includes('\n') : !box.value.slice(box.selectionEnd).includes('\n')
}

/** What the chat may read: every note in the vault that isn't hidden, as it is right now */
export function noteSource(store: Store, pinned = store.state.vault): NoteSource {
  const vault = () => {
    const v = store.state.vault
    if (!v) throw new Error('No vault is open')
    // Another vault was opened while an answer was on its way: it never reads that one
    if (pinned && v !== pinned) throw new Error('Another vault was opened')
    return v
  }
  // Hidden files, and notes whose owner set `agents: false`, are not there for the chat
  const visible = (p: string | null | undefined): p is string => !!p && /\.md$/i.test(p) && !isHiddenPath(p) && !hiddenFromAgents(store.state.vault?.get(p)?.frontmatter)
  return {
    search: (query, limit) =>
      vault()
        .search(query, limit + 10)
        .filter((h) => visible(h.path))
        .slice(0, limit)
        .map((h) => ({ ...h, updated: confirmedDate(store.state.vault?.get(h.path) ?? {}) })),
    list: (folder) =>
      vault()
        .allNotes()
        .filter((n) => visible(n.path) && (!folder || n.path.startsWith(`${folder}/`)))
        .map((n) => ({ path: n.path, title: n.title, tags: n.tags, updated: confirmedDate(n) })),
    resolve: (note) => {
      const v = vault()
      const path = v.get(note) ? note : v.resolveLink(note.replace(/\.md$/i, ''))
      return visible(path) && v.get(path) ? path : null
    },
    stale: (path) => {
      const meta = vault().get(path)
      return meta ? staleNote(meta) : null
    },
    backlinks: (path) =>
      vault()
        .backlinks(path)
        .filter((b) => visible(b.note.path))
        .map((b) => ({ path: b.note.path, title: b.note.title })),
    read: async (path) => {
      vault()
      if (!visible(path)) throw new Error('Not a note')
      const text = await store.currentText(path)
      if (text === null) throw new Error('No such note')
      return text
    },
    readComponent: async (name) => {
      vault()
      return /^[a-z][a-z0-9-]{1,31}$/.test(name) ? store.currentText(`${COMPONENTS_DIR}/${name}.yaml`) : null
    },
    exists: (p) =>
      vault()
        .entries()
        .some((e) => e.path === p),
    pictures: (folder) =>
      vault()
        .entries()
        .map((e) => e.path)
        .filter((p) => isImagePath(p) && !isHiddenPath(p) && (!folder || p.startsWith(`${folder}/`)))
        .toSorted(),
    sheets: {
      sheets: () =>
        vault()
          .entries()
          .map((e) => e.path)
          .filter((p) => /\.(csv|tsv)$/i.test(p) && !isHiddenPath(p))
          .toSorted(),
      readSheet: async (path) => (/\.(csv|tsv)$/i.test(path) && !isHiddenPath(path) ? sheetText(vault(), path) : null),
      showSheet: (path, v) => {
        askView(path, v)
        if (store.state.activePath !== path) store.open(path)
      },
    },
  }
}

/**
 * The chat. It holds the conversation on screen, sends messages to whichever
 * provider is picked, and keeps the changes the answer proposed until the
 * person accepts or rejects each one. It reads notes freely. Its own writes
 * go only through `store.applyProposal`, after an Accept.
 *
 * A local agent is different: it is a program on the person's computer, and a
 * tool it runs after the person allowed it (an edit, a shell command) writes
 * to disk directly. Hatch can't stop that. It saves the open note before each
 * turn, and when the agent reports a changed file it puts the new text in the
 * open editor and in History.
 */
/** The signed-in account's key store, on the web only: the desktop keeps keys in the system keychain */
function accountKeys(store: Store): AccountSide {
  const client = store.accountClient
  if (store.platform.secrets || !client?.request) return null
  const { user, checked } = store.state.account
  if (!user) return checked ? null : 'checking'
  const api = createApi(client.request.bind(client))
  return {
    user: user.id,
    list: () => api.aiKeys(),
    keep: async (on) => {
      await api.keepAiKeys({ body: { on } })
    },
    set: async (name, key) => {
      await api.setAiKey({ params: { name }, body: { key } })
    },
    remove: async (name) => {
      await api.removeAiKey({ params: { name } })
    },
  }
}

export class ChatController {
  state: ChatState = { id: newId(), title: '', items: [], busy: false, history: [], withNote: true, mentions: [], selectionOff: false, editing: null, draft: null, pictures: [] }
  private listeners = new Set<() => void>()
  private messages: ChatMessage[] = []
  private book = new ProposalBook()
  private abort: AbortController | null = null
  /** Notes read during the turn under way */
  private used = new Set<string>()
  private running: ChatProvider | null = null
  private agents = new Map<string, ChatProvider & { close(): void }>()
  private conversations = new ConversationStore()
  private seq = 0
  /** Goes up whenever another conversation or vault takes the screen. A turn from before stops writing to it */
  private gen = 0
  private scopeSeen: string | null = null
  private made: AiConfig | null = null
  /** Files an agent changed are taken in one after another */
  private disk: Promise<void> = Promise.resolve()

  constructor(private store: Store) {}

  /** Settings and keys. Made on first use: the store isn't finished when the chat is created */
  get config(): AiConfig {
    return (this.made ??= new AiConfig(this.store.platform, undefined, () => accountKeys(this.store)))
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.state
  private set(patch: Partial<ChatState>) {
    const was = this.addressed()
    this.state = { ...this.state, ...patch }
    // The address names the chat on screen once it is saved
    if (this.addressed() !== was) this.store.router.sync()
    for (const fn of this.listeners) fn()
  }

  /** The chat the address should name: the one on screen once it has something in it, or the one being read */
  addressed(): string | null {
    if (this.state.resuming) return this.state.id
    return this.state.items.length ? this.state.id : null
  }

  /** Open a saved chat named in the address. Until it is read the panel stays blank, and if it is gone a new chat starts */
  async resume(id: string) {
    if (id === this.state.id && !this.state.resuming) return
    this.set({ id, resuming: true })
    const c = await this.conversations.get(id).catch(() => null)
    if (this.state.id !== id || !this.state.resuming) return
    if (!c) return this.set({ id: newId(), items: [], resuming: false })
    this.leave()
    this.messages = c.messages
    this.book = new ProposalBook()
    this.book.restore(c.items.flatMap((it) => (it.kind === 'edit' && it.status === 'pending' ? [it.edit] : [])))
    this.set({ id: c.id, title: c.title, items: c.items, busy: false, mentions: [], editing: null, resuming: false })
  }
  private scope = () => this.store.state.vaultLocation || this.store.state.vaultName

  /** Open the chat panel. `fresh` starts a new conversation */
  show(fresh = false, draft?: string) {
    // AI chat is turned off (Settings, Features)
    if (!this.store.state.features.ai) return
    if (fresh) this.newChat()
    if (draft !== undefined) this.set({ draft: { text: draft, n: (this.state.draft?.n ?? 0) + 1 } })
    if (this.store.state.panel !== CHAT_PANEL) this.store.togglePanel(CHAT_PANEL)
    // The panel draws a moment after it opens: put the cursor in the box once it is there
    let tries = 0
    const focus = () => {
      const box = document.querySelector<HTMLElement>('.h-chat-input')
      if (box) box.focus()
      else if (++tries < 40) requestAnimationFrame(focus)
    }
    requestAnimationFrame(focus)
  }

  /** The panel is on screen: find keys, agents and each service's models, and this vault's earlier conversations */
  async opened() {
    void this.config.prefetchModels()
    const scope = this.scope()
    if (this.scopeSeen !== scope) {
      // Another vault: its own conversations, and a clean start
      if (this.scopeSeen !== null) this.newChat()
      this.scopeSeen = scope
    }
    this.set({ history: await this.conversations.list(scope) })
  }

  // -- what goes along with a message ----------------------------------------------

  setWithNote(on: boolean) {
    this.set({ withNote: on })
  }
  setSelectionOff(off: boolean) {
    if (off !== this.state.selectionOff) this.set({ selectionOff: off })
  }
  mention(path: string) {
    if (!this.state.mentions.includes(path)) this.set({ mentions: [...this.state.mentions, path] })
  }
  unmention(path: string) {
    this.set({ mentions: this.state.mentions.filter((p) => p !== path) })
  }

  /**
   * Attach pictures to the next message. Each is saved in the vault at once, next to the open
   * note (or in Pictures.assets when none is open), so the chat can put it in a note or a component
   */
  async attachPictures(files: File[]): Promise<void> {
    const vault = this.store.state.vault
    const images = files.filter((f) => f.type.startsWith('image/'))
    if (!vault || !images.length) return
    const note = this.store.activeFile()
    const owner = note?.endsWith('.md') ? note : 'Pictures.md'
    const saved: string[] = []
    for (const f of images) {
      const ext = f.type.split('/')[1]!.replace('jpeg', 'jpg').replace('svg+xml', 'svg')
      const name = f.name && f.name !== 'image.png' ? f.name : `Pasted image ${Date.now()}.${ext}`
      try {
        saved.push((await vault.saveAttachment(owner, name, new Uint8Array(await f.arrayBuffer()))).path)
      } catch (error) {
        this.store.notify(`${name} could not be saved. ${error instanceof Error ? error.message : ''}`.trim(), 'error')
      }
    }
    if (saved.length && this.store.state.vault === vault) this.set({ pictures: [...this.state.pictures, ...saved] })
  }
  /** Take a picture off the next message. It stays in the vault, where the Files panel can delete it */
  unattachPicture(path: string) {
    this.set({ pictures: this.state.pictures.filter((p) => p !== path) })
  }

  /** The text selected in the open note, when there is some */
  selection(): string {
    const ed = this.store.editor
    const path = this.store.activeFile()
    if (!ed || ed.view.isDestroyed || !path || !this.store.holds(path)) return ''
    const { from, to } = ed.view.state.selection
    return from === to ? '' : ed.view.state.doc.textBetween(from, to, '\n').trim()
  }

  private chips(): ContextChip[] {
    const note = this.store.activeFile()
    const chips: ContextChip[] = []
    if (this.state.withNote && note?.endsWith('.md')) chips.push({ kind: 'note', value: note })
    const selected = this.state.selectionOff ? '' : this.selection()
    if (selected) chips.push({ kind: 'selection', value: selected.slice(0, 8000) })
    for (const m of this.state.mentions) if (m !== note || !this.state.withNote) chips.push({ kind: 'note', value: m })
    for (const p of this.state.pictures) chips.push({ kind: 'picture', value: p })
    return chips
  }

  /** The message as the model gets it: what was typed, after the notes it is about */
  private async withContext(text: string, chips: ContextChip[], agent: boolean): Promise<string> {
    if (!chips.length) return text
    const open = this.store.activeFile()
    const parts: string[] = []
    for (const c of chips) {
      if (c.kind === 'picture') parts.push(`The person attached a picture, saved in the vault at ${c.value}. Use it in a note or component as "[[${c.value}]]"`)
      else if (c.kind === 'selection') parts.push(`The person selected this text in ${open ?? 'the open note'}:\n"""\n${c.value}\n"""`)
      else if (agent) parts.push(`${c.value === open ? 'The open note is' : 'The person points you to'} ${c.value}`)
      else {
        // An agent reads files itself. A model gets the text, so it need not ask
        const body = (await this.store.currentText(c.value)) ?? ''
        const cut = body.length > NOTE_LIMIT ? `${body.slice(0, NOTE_LIMIT)}\n(The note goes on. Use read_note for all of it.)` : body
        parts.push(`${c.value === open ? 'The open note' : 'A note the person points you to'}, ${c.value}:\n"""\n${cut}\n"""`)
      }
    }
    return `${parts.join('\n\n')}\n\n${text}`
  }

  // -- sending --------------------------------------------------------------------------

  private item<T extends ChatItem>(item: T): T {
    this.set({ items: [...this.state.items, item] })
    return item
  }
  private patch(id: string, change: Partial<ChatItem>) {
    this.set({ items: this.state.items.map((it) => (it.id === id ? ({ ...it, ...change } as ChatItem) : it)) })
  }
  private nextId = () => `i${++this.seq}-${Date.now().toString(36)}`
  private fail(error: ChatError) {
    this.item({ kind: 'error', id: this.nextId(), error })
  }

  /** The provider picked at the top of the panel, ready to answer. Or the reason it can't */
  private async provider(): Promise<{ provider: ChatProvider; model: string } | { error: ChatError }> {
    const config = this.config
    await Promise.all([config.load(), loadRuntime()])
    const id: ProviderId = config.state.settings.provider
    if (id.startsWith('agent:')) {
      const bridge = this.store.platform.agents
      const agent = config.state.agents?.find((a) => `agent:${a.id}` === id)
      if (!bridge || !agent) return { error: { code: 'agent', message: 'That agent is not on this device. Pick another provider at the top of the chat.' } }
      const vault = this.store.state.vaultLocation
      if (!vault) return { error: { code: 'agent', message: 'Agents need a vault that is a folder on this computer.' } }
      return { provider: this.agent(agent, vault), model: '' }
    }
    const which = id as KeyProvider
    const provider = await config.service(which)
    if (!provider) return { error: { code: 'no_key', message: `Add an API key in Settings, AI. ${PROVIDER_NAMES[which]} needs one to answer.` } }
    const model = config.model(which)
    if (!model) return { error: { code: 'model', message: 'Pick a model at the top of the chat.' } }
    return { provider, model }
  }

  private agent(agent: AgentStatus, vault: string) {
    const key = `${agent.id}\n${vault}`
    let p = this.agents.get(key)
    if (!p) {
      const store = this.store
      p = runtime!.agentProvider({
        bridge: store.platform.agents!,
        agent,
        vault,
        notes: noteSource(store),
        readFile: async (path) => {
          const text = isHiddenPath(path) || hiddenFromAgents(store.state.vault?.get(path)?.frontmatter) ? null : await store.currentText(path)
          if (text === null) throw new Error('No such file')
          return text
        },
        // Always the conversation that is open now
        book: { propose: (path, before, after) => this.book.propose(path, before, after), overlay: (path) => this.book.overlay(path) },
      })
      this.agents.set(key, p)
    }
    return p
  }

  /** Send a message. Resolves when the answer is complete, stopped or failed. `context` sends what went with an earlier message again */
  async send(text: string, context?: ContextChip[]): Promise<void> {
    const typed = text.trim()
    const vault = this.store.state.vault
    if (!typed || this.state.busy || !vault) return
    // An edited message takes the place of the one it edits, and of everything after it
    if (this.state.editing) {
      const id = this.state.editing
      this.set({ editing: null })
      this.rewind(id)
    }
    // Another vault was opened while the panel was closed: its own conversations
    if (this.scopeSeen !== null && this.scopeSeen !== this.scope()) {
      this.newChat()
      this.scopeSeen = this.scope()
      this.set({ history: await this.conversations.list(this.scopeSeen) })
    }
    const gen = this.gen
    const mine = () => this.gen === gen && this.store.state.vault === vault
    const messages = this.messages
    const chips = context ?? this.chips()
    this.item({ kind: 'user', id: this.nextId(), text: typed, context: chips, at: messages.length })
    this.set({ busy: true, mentions: [], pictures: [], title: this.state.title || typed.replace(/\s+/g, ' ').slice(0, 60) })
    const abort = (this.abort = new AbortController())
    this.used = new Set()
    try {
      // What is being typed reaches disk first: an agent reads and edits the files themselves
      await this.store.flushActive()
      const ready = await this.provider()
      if (!mine()) return
      if ('error' in ready) return this.fail(ready.error)
      const { provider, model } = ready
      this.running = provider
      const content = await this.withContext(typed, chips, provider.kind === 'agent')
      if (!mine()) return
      messages.push({ role: 'user', text: content })
      const { runTurn, SYSTEM_PROMPT, vaultTools } = await loadRuntime()
      const plugin = pluginAgent(this.store.plugins, SYSTEM_PROMPT)
      const turn = runTurn({
        provider,
        model,
        system: plugin.system,
        messages,
        tools: [...vaultTools(noteSource(this.store, vault), this.book), ...plugin.tools],
        signal: abort.signal,
        conversation: this.state.id,
      })
      // The answer being written. Text after a tool row starts a new block
      let writing: string | null = null
      for (;;) {
        const r = await turn.next()
        if (!mine()) {
          abort.abort()
          break
        }
        if (r.done) {
          messages.push(...r.value)
          break
        }
        writing = this.show1(r.value, writing)
      }
    } catch (e) {
      if (mine()) this.fail({ code: 'provider', message: `Something went wrong: ${e instanceof Error ? e.message : String(e)}` })
    } finally {
      if (this.abort === abort) this.abort = null
      // The screen moved on to another conversation or vault, which keeps its own state
      if (mine()) {
        // A tool still marked as running when the turn ended never finished
        // The notes it read go under the answer, once
        const used = [...this.used].filter((p) => /\.md$/i.test(p) && vault.has(p))
        if (used.length) this.item({ kind: 'sources', id: this.nextId(), paths: used })
        const now = Date.now()
        this.set({
          busy: false,
          items: this.state.items.map((it) =>
            it.kind === 'tool' && it.status === 'running'
              ? { ...it, status: 'failed' as const }
              : it.kind === 'permission' && it.status === 'waiting'
                ? { ...it, status: 'rejected' as const }
                : it.kind === 'thinking' && it.ms === undefined
                  ? { ...it, ms: now - it.started }
                  : it,
          ),
        })
        this.running = null
        void this.persist()
      }
    }
  }

  /** Put one event on screen. Returns the id of the answer or thinking block being written, if any */
  private show1(ev: StreamEvent, writing: string | null): string | null {
    const cur = writing ? this.state.items.find((it) => it.id === writing) : null
    if (ev.type === 'thinking') {
      if (cur?.kind === 'thinking') {
        this.patch(cur.id, { text: cur.text + ev.delta })
        return cur.id
      }
      return this.item({ kind: 'thinking', id: this.nextId(), text: ev.delta, started: Date.now() }).id
    }
    if (ev.type === 'native') return writing
    // Anything else ends the thinking: it says how long it took
    if (cur?.kind === 'thinking') this.endThinking(cur)
    if (ev.type === 'text') {
      if (cur?.kind === 'assistant') {
        this.patch(cur.id, { text: cur.text + ev.delta })
        return cur.id
      }
      return this.item({ kind: 'assistant', id: this.nextId(), text: ev.delta }).id
    }
    if (ev.type === 'tool_call') {
      // An agent's edit writes to disk itself: keep each note as it is now, so History has the text from before
      const paths = ev.call.input.paths
      if (['edit', 'delete', 'move'].includes(ev.call.name) && Array.isArray(paths)) for (const p of paths) if (typeof p === 'string') void this.keepBefore(p)
      this.item({
        kind: 'tool',
        id: this.nextId(),
        call: ev.call.id,
        name: ev.call.name,
        label: ev.label ?? runtime!.describeCall(ev.call),
        doing: ev.label ?? runtime!.describeCall(ev.call, true),
        status: 'running',
      })
    } else if (ev.type === 'tool_result') {
      const row = this.state.items.find((it) => it.kind === 'tool' && it.call === ev.result.id && it.status === 'running')
      const why = ev.result.isError ? ev.result.output.trim().slice(0, 300) : ''
      if (row) this.patch(row.id, { status: ev.result.isError ? 'failed' : 'done', ...(why ? { detail: why } : {}) })
    } else if (ev.type === 'proposed_edit') {
      // A second change to the same note takes the place of the first card, and comes down to where
      // the conversation is now, so what is waiting is always under the latest answer
      const earlier = this.state.items.find((it) => it.kind === 'edit' && it.edit.id === ev.edit.id && it.status === 'pending')
      if (earlier) this.set({ items: this.state.items.filter((it) => it !== earlier) })
      this.item({ kind: 'edit', id: this.nextId(), edit: ev.edit, status: 'pending' })
    } else if (ev.type === 'permission') {
      // The agent asks before it writes: the text from before goes in History now, while it is still there
      for (const d of ev.request.diffs ?? []) if (d.before !== null) void this.store.history.snapshot(d.path, d.before)
      this.item({ kind: 'permission', id: this.nextId(), request: ev.request, status: 'waiting' })
    } else if (ev.type === 'used') {
      for (const p of ev.paths) this.used.add(p)
    } else if (ev.type === 'changed') {
      const v = this.store.state.vault
      this.disk = this.disk.then(() => this.changedOnDisk(ev.paths, v)).catch(() => {})
    } else if (ev.type === 'error') this.fail(ev.error)
    else if (ev.type === 'done' && ev.reason === 'length') this.item({ kind: 'note', id: this.nextId(), text: 'The answer was cut off because it got too long. Ask it to go on.' })
    return null
  }

  private endThinking(it: Extract<ChatItem, { kind: 'thinking' }>) {
    if (it.ms === undefined) this.patch(it.id, { ms: Date.now() - it.started })
  }

  /**
   * An agent changed files itself, after the person allowed it. The open note takes the
   * new text at once (or the next save would put the old text back), the tree and index
   * catch up, and the new text is marked in History.
   */
  private async changedOnDisk(paths: string[], v: Store['state']['vault']) {
    if (!v || this.store.state.vault !== v) return
    await v.syncFromDisk().catch(() => {})
    this.store.leaveMissingNote()
    for (const p of paths) {
      if (!/\.md$/i.test(p) || !v.has(p)) continue
      // What the agent wrote, read before the open editor takes it in: with unsaved typing the file then holds the person's text
      const text = await v.read(p).catch(() => null)
      await this.store.takeFromDisk(p).catch(() => {})
      if (text !== null) void this.store.history.snapshot(p, text, 'AI edit')
    }
  }

  /** A note as it is before an agent's edit, kept in History */
  private async keepBefore(path: string) {
    const v = this.store.state.vault
    if (!v || !/\.md$/i.test(path) || !v.has(path)) return
    const text = await v.read(path).catch(() => null)
    if (text !== null) await this.store.history.snapshot(path, text)
  }

  stop() {
    this.abort?.abort()
  }

  /** Answer an agent's question. Null turns it down */
  answer(itemId: string, optionId: string | null) {
    const it = this.state.items.find((x) => x.id === itemId)
    if (it?.kind !== 'permission' || it.status !== 'waiting') return
    const kind = it.request.options.find((o) => o.id === optionId)?.kind
    this.patch(itemId, { status: kind === 'allow_once' || kind === 'allow_always' ? 'allowed' : 'rejected' })
    this.running?.answerPermission?.(it.request.id, optionId)
  }

  // -- trying again ------------------------------------------------------------------------

  /** The last message, if the conversation can go back to before it */
  lastAsked(): Extract<ChatItem, { kind: 'user' }> | null {
    const last = this.state.items.findLast((it) => it.kind === 'user')
    return last?.kind === 'user' && last.at !== undefined && last.at <= this.messages.length ? last : null
  }

  /**
   * Take the conversation back to before a message: it and everything after
   * it go. Changes it proposed that are still waiting go with it. Accepted
   * ones stay in their notes, and in History.
   */
  private rewind(userId: string) {
    const i = this.state.items.findIndex((it) => it.id === userId)
    const it = this.state.items[i]
    if (it?.kind !== 'user' || it.at === undefined || this.state.busy) return
    for (const gone of this.state.items.slice(i)) if (gone.kind === 'edit' && gone.status === 'pending') this.book.settle(gone.edit.id)
    this.messages.splice(it.at)
    // An agent keeps its own session: a new one gets the conversation as it is now
    for (const a of this.agents.values()) a.close()
    this.agents.clear()
    this.set({ items: this.state.items.slice(0, i) })
  }

  /** Ask the last message again, with what went with it */
  retry(): Promise<void> {
    const last = this.lastAsked()
    if (!last || this.state.busy) return Promise.resolve()
    this.rewind(last.id)
    return this.send(last.text, last.context)
  }

  /** Edit the last message. The panel puts its text in the box */
  startEdit(): string | null {
    const last = this.lastAsked()
    if (!last || this.state.busy) return null
    this.set({ editing: last.id })
    return last.text
  }
  cancelEdit() {
    if (this.state.editing) this.set({ editing: null })
  }

  // -- proposed changes -------------------------------------------------------------------

  pending(): Extract<ChatItem, { kind: 'edit' }>[] {
    return this.state.items.filter((it): it is Extract<ChatItem, { kind: 'edit' }> => it.kind === 'edit' && it.status === 'pending')
  }

  /** Put a proposed change into its note. If the note changed since, nothing is written and the card says so */
  async accept(itemId: string): Promise<void> {
    const it = this.state.items.find((x) => x.id === itemId)
    if (it?.kind !== 'edit' || it.status !== 'pending' || it.busy) return
    this.patch(itemId, { busy: true })
    let status: 'accepted' | 'stale' = 'stale'
    try {
      status = (await this.store.applyProposal(it.edit)) === 'changed' ? 'stale' : 'accepted'
    } catch (e) {
      this.store.notify(`Couldn't change ${it.edit.path}: ${e instanceof Error ? e.message : String(e)}`, 'error')
      this.patch(itemId, { busy: false })
      return
    }
    this.book.settle(it.edit.id)
    this.patch(itemId, { status, busy: false })
    void this.persist()
  }

  reject(itemId: string) {
    const it = this.state.items.find((x) => x.id === itemId)
    if (it?.kind !== 'edit' || it.status !== 'pending') return
    this.book.settle(it.edit.id)
    this.patch(itemId, { status: 'rejected' })
    void this.persist()
  }

  async acceptAll() {
    for (const it of this.pending()) await this.accept(it.id)
  }

  /** The note changed under a proposal: ask for the change again, against the note as it is now */
  rerun(itemId: string) {
    const it = this.state.items.find((x) => x.id === itemId)
    if (it?.kind !== 'edit') return
    return this.send(`${it.edit.path} changed since you proposed that. Read it again and propose the same change against the note as it is now.`)
  }

  // -- conversations ------------------------------------------------------------------------

  /** The conversation on screen is put away: its turn stops, and its agents with it (each one is a process on this computer) */
  private leave() {
    // What was said so far stays in Earlier chats
    if (this.state.busy) void this.persist()
    this.stop()
    this.gen++
    this.running = null
    for (const a of this.agents.values()) a.close()
    this.agents.clear()
  }

  /** AI chat was turned off (Settings, Features): the turn stops and agents close. The conversation stays for when it comes back */
  turnOff() {
    this.leave()
  }

  newChat() {
    this.leave()
    this.messages = []
    this.book = new ProposalBook()
    this.set({ id: newId(), title: '', items: [], busy: false, mentions: [], withNote: true, selectionOff: false, editing: null, resuming: false, pictures: [] })
  }

  async open(id: string) {
    if (id === this.state.id && !this.state.resuming) return
    const c = await this.conversations.get(id)
    if (!c) return
    this.leave()
    this.messages = c.messages
    this.book = new ProposalBook()
    this.book.restore(c.items.flatMap((it) => (it.kind === 'edit' && it.status === 'pending' ? [it.edit] : [])))
    this.set({ id: c.id, title: c.title, items: c.items, busy: false, mentions: [], editing: null, resuming: false })
  }

  async forget(id: string) {
    await this.conversations.remove(id)
    if (id === this.state.id) this.newChat()
    this.set({ history: this.state.history.filter((h) => h.id !== id) })
  }

  private async persist() {
    if (!this.state.items.length) return
    const c: Conversation = {
      id: this.state.id,
      scope: this.scope(),
      title: this.state.title,
      at: Date.now(),
      items: this.state.items.map((it) => (it.kind === 'edit' ? { ...it, busy: false } : it)),
      messages: this.messages,
    }
    await this.conversations.put(c)
    this.set({ history: await this.conversations.list(c.scope) })
  }
}
