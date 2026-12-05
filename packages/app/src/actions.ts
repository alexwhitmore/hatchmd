import { ApiFailure, createApi, type Out, type Routes } from '@hatch/api'
import { useSyncExternalStore } from 'react'
import type { Store } from './store.ts'

/**
 * Changes to things on the server (a site's settings, a vault's name and
 * people) that show at once and reach the server when they can, the way
 * Replicache and Zero do it.
 *
 * A change goes into a log kept on this device, the screen shows it applied
 * on top of what the server last said, and it's sent in order. Offline, or
 * when the answer never arrives, it waits and goes again later with the same
 * Idempotency-Key, so the server does it once (apps/server/src/replay.ts).
 * If the server refuses it, it's taken back and the reason is shown.
 *
 * Only changes that are safe to show before the server agrees belong here:
 * nothing that creates a secret (a new link key, a webhook) or that removes
 * someone's access.
 */

/** The routes a change can go through, and the input each takes */
interface Inputs {
  updateSite: { params: { id: string }; body: { title?: string; visibility?: 'public' | 'link' | 'invite'; invites?: string[]; newsletter?: boolean } }
  invite: { params: { vault: string }; body: { email: string; role?: 'manager' | 'editor' | 'viewer' | 'guest' } }
  cancelInvite: { params: { vault: string; invite: string } }
  setNotifications: { params: { id: string }; body: { email: boolean } }
}
export type ActionRoute = keyof Inputs

/** Narrow a pending change to one route, to read its input */
export const isAction = <K extends ActionRoute>(a: PendingAction, route: K): a is PendingAction<K> => a.route === route

export interface PendingAction<K extends ActionRoute = ActionRoute> {
  id: string
  route: K
  input: Inputs[K]
  /** What it changes, like site:<id> or vault:<id>, for the screens that show it */
  key: string
  /** The signed-in account it belongs to (server address and user), so another account never sends it */
  account: string
  at: number
  /** It went out at least once, so the server may have done it even without an answer: it can't be taken back */
  sent?: boolean
  /** Answers that said "not now" (the server was down or busy), counted to give up after a while */
  fails?: number
  /** The tab that sends it. Another tab takes it over once that one is closed. */
  tab?: string
}

const SAVED = 'pending-actions'
/** Waits between tries while the server can't be reached, then the last one repeats */
const BACKOFF = [2_000, 10_000, 30_000, 120_000]
/** A server that keeps failing or refusing for now (about ten minutes of tries) means it won't take this one */
const MAX_FAILS = 8
/** Changes left from an account nobody signs in to any more go after this long */
const KEEP = 30 * 86_400_000
/** One tab sends at a time, so two tabs never send the same change at once */
const LOCK = 'hatch-pending-actions'
/** Each open tab holds a lock named after it, so the others can tell when it's closed */
const TAB_LOCK = 'hatch-tab:'
/** How often an open tab looks for changes a closed tab left behind */
const ADOPT_EVERY = 30_000

/** The browser's locks, where it has them */
const locks = () => (typeof navigator === 'undefined' ? undefined : navigator.locks)

/** What each change was, for the message when the server refuses one nobody is waiting on (after a reload) */
const WHAT: Record<ActionRoute, string> = {
  updateSite: 'A change to your site wasn’t saved',
  invite: 'An invite wasn’t sent',
  cancelInvite: 'An invite wasn’t canceled',
  setNotifications: 'A change to email notifications wasn’t saved',
}

type Waiter = { resolve: (v: unknown) => void; reject: (e: unknown) => void }

/** How an answer that isn't the result is handled */
function verdict(a: PendingAction, e: unknown): 'offline' | 'later' | 'done' | 'refused' {
  // Never reached the server: offline, or the connection dropped. Wait as long as it takes.
  if (!(e instanceof ApiFailure)) return 'offline'
  // Signed out: it waits for the person to sign in again
  if (e.status === 401) return 'offline'
  // Already gone: canceling an invite that's no longer there did what it was for
  if (a.route === 'cancelInvite' && e.status === 404) return 'done'
  // Down or busy for a moment: tried again, but not forever
  if (e.status >= 500 || e.status === 429) return (a.fails ?? 0) + 1 >= MAX_FAILS ? 'refused' : 'later'
  return 'refused'
}

export class Actions {
  private list: PendingAction[]
  private waiters = new Map<string, Waiter[]>()
  private listeners = new Set<() => void>()
  private answered = new Set<(a: PendingAction, out: unknown) => void>()
  /** One list per key between changes, so React sees the same snapshot */
  private byKey = new Map<string, PendingAction[]>()
  /** Changes this tab finished or took back, so writing the log never brings them back */
  private gone = new Set<string>()
  private sending = false
  /** A flush was asked for while sending (a change made from another's answer): it runs once this one ends */
  private again = false
  /** The change on the wire right now, which can't be taken back */
  private inFlight: string | null = null
  private tries = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** This tab, as the log names it */
  private tab = newId()

  constructor(private store: Store) {
    const old = Date.now() - KEEP
    // What a reload finds is this tab's to send: its old tab is gone
    this.list = this.disk()
      .filter((a) => a.at > old)
      .map((a) => ({ ...a, tab: this.tab }))
    // Held until the tab closes
    void locks()
      ?.request(TAB_LOCK + this.tab, () => new Promise<never>(() => {}))
      .catch(() => {})
    if (typeof document !== 'undefined') setInterval(() => void this.adopt(), ADOPT_EVERY)
    if (typeof addEventListener === 'function') {
      addEventListener('online', () => void this.flush())
      // Another tab finished one of the changes this tab also has: it's off this screen too
      addEventListener('storage', (e) => {
        if (!e.key?.endsWith(SAVED)) return
        const there = new Set(this.disk().map((a) => a.id))
        const before = this.list.length
        this.list = this.list.filter((a) => there.has(a.id) || a.id === this.inFlight || this.waiters.has(a.id))
        if (this.list.length !== before) this.changed(false)
        // A tab that closed may have left changes behind
        void this.adopt()
      })
      // Back to this tab: a good moment to look for them too
      addEventListener('focus', () => void this.adopt())
    }
    // Changes made before a reload go out once the account is known again
    let was: string | null = null
    store.subscribe(() => {
      const now = this.account()
      if (now === was) return
      was = now
      if (now && this.list.some((x) => x.account === now)) void this.flush()
    })
  }

  /** The log as it's saved, which every tab of the app shares */
  private disk(): PendingAction[] {
    const saved = this.store.platform.settings.get<PendingAction[]>(SAVED, [])
    return Array.isArray(saved) ? saved.filter((a) => a && typeof a.id === 'string' && typeof a.route === 'string') : []
  }

  /** The signed-in account, as the log names it. Null when nobody is signed in. */
  private account(): string | null {
    const ac = this.store.accountClient
    const user = this.store.state.account.user
    return ac?.request && ac.baseUrl && user ? `${ac.baseUrl}#${user.id}` : null
  }

  /**
   * Make a change. It shows at once through `pending(key)`, and the promise
   * settles with the server's answer: whenever that comes, even after a long
   * time offline. It rejects only when the server refused the change.
   */
  run<K extends ActionRoute>(route: K, input: Inputs[K], key: string): Promise<Out<Routes[K]>> {
    const account = this.account()
    if (!account) return Promise.reject(new Error('Sign in first.'))
    const action: PendingAction<K> = { id: newId(), route, input, key, account, at: Date.now(), tab: this.tab }
    this.list = [...this.list, action]
    const answer = this.answerTo(action.id) as Promise<Out<Routes[K]>>
    this.changed()
    void this.flush()
    return answer
  }

  /**
   * The server's answer to a change still on its way, or null when there's no
   * such change. For a screen that needs what the server made (an invite's
   * own id) before it can change it again.
   */
  answer(id: string): Promise<unknown> | null {
    return this.list.some((a) => a.id === id) ? this.answerTo(id) : null
  }

  private answerTo(id: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.waiters.set(id, [...(this.waiters.get(id) ?? []), { resolve, reject }])
    })
  }

  /**
   * Take back a change that has never gone out (an invite made offline, then
   * canceled). False once it was sent, even without an answer, since the
   * server may have done it: then wait for `answer(id)` and undo it the usual way.
   */
  cancel(id: string): boolean {
    const a = this.list.find((x) => x.id === id)
    if (!a || a.sent || id === this.inFlight) return false
    this.list = this.list.filter((x) => x.id !== id)
    this.gone.add(id)
    for (const w of this.waiters.get(id) ?? []) w.reject(new DOMException('Canceled', 'AbortError'))
    this.waiters.delete(id)
    this.changed()
    return true
  }

  /** The changes still on their way for one thing, oldest first */
  pending(key: string): PendingAction[] {
    let list = this.byKey.get(key)
    if (!list) this.byKey.set(key, (list = this.list.filter((a) => a.key === key)))
    return list
  }

  /**
   * Hear each change the server took, with its answer: also the ones sent
   * after a reload, which nobody awaits. A screen puts the answer in place of
   * what it showed. Returns the function that stops listening.
   */
  onAnswer(fn: (a: PendingAction, out: unknown) => void): () => void {
    this.answered.add(fn)
    return () => void this.answered.delete(fn)
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /**
   * Take over the changes of tabs that were closed before sending them, so
   * they go out now instead of at the next reload. A tab that's still open
   * holds its lock and keeps its own.
   */
  async adopt(): Promise<void> {
    const account = this.account()
    const l = locks()
    if (!account || !l) return
    const mine = new Set(this.list.map((a) => a.id))
    const theirs = this.disk().filter((a) => a.account === account && !mine.has(a.id) && !this.gone.has(a.id))
    if (!theirs.length) return
    const open = new Set(((await l.query()).held ?? []).map((h) => h.name))
    const left = theirs.filter((a) => !a.tab || !open.has(TAB_LOCK + a.tab))
    if (!left.length) return
    this.list = [...this.list, ...left.map((a) => ({ ...a, tab: this.tab }))].toSorted((a, b) => a.at - b.at)
    this.changed()
    void this.flush()
  }

  /** Send what's waiting, in order. Safe to call any time. */
  async flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.account()) return
    if (this.sending) {
      this.again = true
      return
    }
    this.sending = true
    try {
      const l = locks()
      await (l ? l.request(LOCK, () => this.sendAll()) : this.sendAll())
    } finally {
      this.sending = false
    }
    if (this.again) {
      this.again = false
      // Not while waiting out a failure: its timer flushes when it's time
      if (!this.timer) await this.flush()
    }
  }

  private async sendAll() {
    const account = this.account()
    for (;;) {
      // Signed in as someone else now: their token must never carry this account's changes
      if (!account || this.account() !== account) break
      const next = this.list.find((a) => a.account === account)
      if (!next) break
      // Another tab sent it while this one waited its turn
      if (!this.disk().some((a) => a.id === next.id) && !this.waiters.has(next.id)) {
        this.list = this.list.filter((a) => a.id !== next.id)
        this.changed(false)
        continue
      }
      // The browser knows it's offline: nothing goes out, so the change can still be taken back
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break
      try {
        this.inFlight = next.id
        if (!next.sent) {
          next.sent = true
          this.save()
        }
        const out = await this.send(next).finally(() => (this.inFlight = null))
        this.done(next, out)
        this.tries = 0
      } catch (e) {
        const v = verdict(next, e)
        if (v === 'done') {
          this.done(next, null)
          continue
        }
        if (v === 'offline' || v === 'later') {
          if (v === 'later') {
            next.fails = (next.fails ?? 0) + 1
            this.save()
          }
          // Tried again on its own, sooner when the browser says it's back online
          this.timer = setTimeout(() => void this.flush(), BACKOFF[Math.min(this.tries++, BACKOFF.length - 1)])
          break
        }
        // Refused: the screen goes back to what the server has, and says why
        this.refuse(next, e)
      }
    }
  }

  private send(a: PendingAction): Promise<unknown> {
    const ac = this.store.accountClient!
    const request = (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set('idempotency-key', a.id)
      return ac.request!(path, { ...init, headers })
    }
    const api = createApi(request) as unknown as Partial<Record<string, (input: unknown) => Promise<unknown>>>
    const call = api[a.route]
    // Saved by an older version of the app, for a route this one doesn't have
    if (typeof call !== 'function') return Promise.reject(new ApiFailure(410, 'This change can’t be sent any more', 'gone', {}))
    return call(a.input)
  }

  private done(a: PendingAction, out: unknown) {
    this.finish(a)
    for (const fn of this.answered) fn(a, out)
    for (const w of this.waiters.get(a.id) ?? []) w.resolve(out)
    this.waiters.delete(a.id)
    // Off the screen a moment later, once the answer (or the server's own state) is in place, so nothing flips back
    setTimeout(() => this.changed(false), 0)
  }

  private refuse(a: PendingAction, e: unknown) {
    this.finish(a)
    const waiting = this.waiters.get(a.id)
    if (waiting) for (const w of waiting) w.reject(e)
    else this.store.notify(`${WHAT[a.route] ?? 'A change wasn’t saved'}: ${e instanceof Error ? e.message : String(e)}`, 'error')
    this.waiters.delete(a.id)
    setTimeout(() => this.changed(false), 0)
  }

  /** Out of the log on disk at once, so a reload never sends it again */
  private finish(a: PendingAction) {
    this.list = this.list.filter((x) => x.id !== a.id)
    this.gone.add(a.id)
    this.save()
  }

  /**
   * Write the log. Other tabs write it too, so this keeps theirs: what's on
   * disk, less what this tab finished, plus what this tab added.
   */
  private save() {
    const disk = this.disk().filter((a) => !this.gone.has(a.id))
    const mine = new Map(this.list.map((a) => [a.id, a]))
    const merged = [...disk.map((a) => mine.get(a.id) ?? a), ...this.list.filter((a) => !disk.some((d) => d.id === a.id))]
    this.store.platform.settings.set(SAVED, merged)
  }

  private changed(save = true) {
    this.byKey.clear()
    if (save) this.save()
    for (const fn of this.listeners) fn()
  }
}

/** Unique enough for a retry key: 22 random url-safe characters */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

/**
 * What the server last said, with this device's changes that are still on
 * their way applied on top. `apply` folds one change into the value.
 */
export function usePending<T>(actions: Actions, key: string, value: T, apply: (value: T, action: PendingAction) => T): T {
  const read = () => actions.pending(key)
  const pending = useSyncExternalStore(actions.subscribe, read, read)
  return pending.reduce(apply, value)
}
