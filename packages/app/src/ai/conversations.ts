import type { ChatError, ChatMessage, PermissionRequest, ProposedEdit, ProposalStatus } from '@hatch/ai'

/** Something added to the message beside what was typed */
export interface ContextChip {
  kind: 'note' | 'selection' | 'picture'
  /** A note's path, the selected text, or a picture's path (saved in the vault) */
  value: string
}

/** One thing in the conversation as the person sees it */
export type ChatItem =
  /** `at` is where the message starts in what the model is sent, so the turn can be taken back to try again */
  | { kind: 'user'; id: string; text: string; context: ContextChip[]; at?: number }
  | { kind: 'assistant'; id: string; text: string }
  /** What the model thought, as it showed it. `ms` is how long, once it is done */
  | { kind: 'thinking'; id: string; text: string; started: number; ms?: number }
  /** `doing` is the line while it runs ("Reading Cabin"), `label` once it is done ("Read Cabin"). `detail` says why it failed */
  | { kind: 'tool'; id: string; call: string; name: string; label: string; doing?: string; detail?: string; status: 'running' | 'done' | 'failed' }
  | { kind: 'edit'; id: string; edit: ProposedEdit; status: ProposalStatus; busy?: boolean }
  | { kind: 'permission'; id: string; request: PermissionRequest; status: 'waiting' | 'allowed' | 'rejected' }
  /** The notes read to answer, as vault paths */
  | { kind: 'sources'; id: string; paths: string[] }
  | { kind: 'error'; id: string; error: ChatError }
  | { kind: 'note'; id: string; text: string }

export interface Conversation {
  id: string
  /** Which vault it belongs to */
  scope: string
  title: string
  /** When it last changed, in ms */
  at: number
  items: ChatItem[]
  /** What the model is sent */
  messages: ChatMessage[]
}

export type ConversationSummary = Pick<Conversation, 'id' | 'title' | 'at'>

const DB = 'hatch-chats'
const STORE = 'chats'
const KEEP = 30

/**
 * Conversations, kept on this device in IndexedDB. They are not in the vault
 * and do not sync. When IndexedDB can't be used they last until the app closes.
 */
export class ConversationStore {
  private memory = new Map<string, Conversation>()
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('No IndexedDB'))
        return
      }
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('scope', 'scope')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB did not open'))
    })
    this.db.catch(() => (this.db = null))
    return this.db
  }

  private async run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open()
    return new Promise<T>((resolve, reject) => {
      const r = fn(db.transaction(STORE, mode).objectStore(STORE))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
    })
  }

  /** Conversations of one vault, newest first */
  async list(scope: string): Promise<ConversationSummary[]> {
    let all: Conversation[]
    try {
      all = await this.run<Conversation[]>('readonly', (s) => s.index('scope').getAll(IDBKeyRange.only(scope)) as IDBRequest<Conversation[]>)
    } catch {
      all = [...this.memory.values()].filter((c) => c.scope === scope)
    }
    const sorted = all.sort((a, b) => b.at - a.at)
    // Old ones go, so the list stays short
    for (const old of sorted.slice(KEEP)) void this.remove(old.id)
    return sorted.slice(0, KEEP).map(({ id, title, at }) => ({ id, title, at }))
  }

  async get(id: string): Promise<Conversation | null> {
    try {
      return (await this.run<Conversation | undefined>('readonly', (s) => s.get(id) as IDBRequest<Conversation | undefined>)) ?? null
    } catch {
      return this.memory.get(id) ?? null
    }
  }

  async put(c: Conversation): Promise<void> {
    try {
      // A plain copy: nothing that can't be stored (a function, a signal) gets in
      await this.run('readwrite', (s) => s.put(JSON.parse(JSON.stringify(c))))
    } catch {
      this.memory.set(c.id, c)
    }
  }

  async remove(id: string): Promise<void> {
    this.memory.delete(id)
    try {
      await this.run('readwrite', (s) => s.delete(id))
    } catch {
      // Not stored there
    }
  }
}
