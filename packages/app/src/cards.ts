import { useSyncExternalStore } from 'react'
import type { AppState, Store } from './store.ts'

/*
 * Sidebar cards: a guide (a short setup checklist) or an announcement, shown
 * one at a time above the account row. Each one is a plain definition in
 * `guides.ts`. What a person has done with them (dismissed, finished steps,
 * folded) lives in device settings, never in the vault.
 */

/** What a card's rules can read */
export interface CardContext {
  state: AppState
  memory: CardMemory
  /** Milliseconds, like Date.now() */
  now: number
  /** Notes in the open vault */
  notes: number
}

export interface GuideStep {
  id: string
  /** Sentence case, a few words: what to do */
  label: string
  /** True once the person has done it, from wherever they did it. Checked on every change, so keep it cheap */
  done(ctx: CardContext): boolean
  /** Pressing the step takes them to where it's done */
  run(store: Store): void
  /** Whether the step applies now (its feature is on, say). Leave out for always */
  when?(state: AppState): boolean
}

/** The steps of a guide that apply now */
export const liveSteps = (guide: Guide, state: AppState): GuideStep[] => (guide.steps.some((s) => s.when) ? guide.steps.filter((s) => !s.when || s.when(state)) : guide.steps)

export interface Guide {
  kind: 'guide'
  id: string
  title: string
  steps: GuideStep[]
  /** Whether it applies. Leave out for always */
  when?(ctx: CardContext): boolean
}

export interface Announcement {
  kind: 'announcement'
  id: string
  title: string
  /** One or two short sentences */
  body: string
  /** ISO date it starts showing. Someone who started using Hatch after it doesn't see it: it isn't news to them */
  from: string
  /** ISO date it stops showing */
  until?: string
  action?: { label: string; run(store: Store): void }
  when?(ctx: CardContext): boolean
}

export type CardDef = Guide | Announcement

/** What this device remembers about cards */
export interface CardMemory {
  /** When this device first ran Hatch, in milliseconds */
  since: number
  /** How the person started (`notes` or a site kit id), once they answered the start screen */
  started: string | null
  /** Notes in the vault when they started, so a new one counts as their first */
  notesAtStart: number
  dismissed: string[]
  /** A guide's id to the steps finished */
  done: Record<string, string[]>
  /** Guides folded down to their title */
  folded: string[]
}

const KEY = 'cards'

export const freshMemory = (now: number): CardMemory => ({ since: now, started: null, notesAtStart: 0, dismissed: [], done: {}, folded: [] })

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Settings from an older build, or edited by hand, still read */
export function readMemory(raw: unknown, now: number): CardMemory {
  const base = freshMemory(now)
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Partial<Record<keyof CardMemory, unknown>>
  const done: Record<string, string[]> = {}
  if (r.done && typeof r.done === 'object') for (const [k, v] of Object.entries(r.done)) done[k] = strings(v)
  return {
    since: typeof r.since === 'number' ? r.since : base.since,
    started: typeof r.started === 'string' ? r.started : null,
    notesAtStart: typeof r.notesAtStart === 'number' ? r.notesAtStart : 0,
    dismissed: strings(r.dismissed),
    done,
    folded: strings(r.folded),
  }
}

/** The steps of a guide that are finished, remembered or seen just now */
function finishedSteps(guide: Guide, ctx: CardContext): Set<string> {
  const remembered = new Set(ctx.memory.done[guide.id] ?? [])
  const out = new Set<string>()
  for (const s of liveSteps(guide, ctx.state)) if (remembered.has(s.id) || s.done(ctx)) out.add(s.id)
  return out
}

/** Whether a card may show now, leaving out whether a guide is finished */
function applies(def: CardDef, ctx: CardContext): boolean {
  if (ctx.memory.dismissed.includes(def.id)) return false
  if (def.when && !def.when(ctx)) return false
  if (def.kind === 'announcement') {
    const from = Date.parse(def.from)
    const until = def.until ? Date.parse(def.until) : Infinity
    if (!(ctx.now >= from && ctx.now < until)) return false
    if (ctx.memory.since > from) return false
  }
  return true
}

/**
 * The one card to show, in the order given, or null. `shown` is the card
 * already on screen: a guide that just got its last check stays until it's
 * closed or the app opens again, so the person sees it finish.
 */
export function pickCard(defs: readonly CardDef[], ctx: CardContext, shown: string | null = null): CardDef | null {
  for (const def of defs) {
    if (!applies(def, ctx)) continue
    if (def.kind === 'guide' && def.id !== shown && finishedSteps(def, ctx).size >= liveSteps(def, ctx.state).length) continue
    return def
  }
  return null
}

/** What the sidebar draws */
export interface CardView {
  card: CardDef | null
  /** Finished step ids, for a guide */
  done: ReadonlySet<string>
  folded: boolean
}

const EMPTY: CardView = { card: null, done: new Set(), folded: false }

/** The store, as far as cards need it */
export type CardHost = Pick<Store, 'subscribe' | 'platform'> & { readonly state: AppState }

/** Test runs (?e2e) keep the sidebar as it was unless they ask for cards (?e2e&cards, or ?e2e&welcome for the start screen's guide) */
const hiddenInTests = () => {
  const search = typeof location === 'undefined' ? '' : location.search
  if (!search.includes('e2e')) return false
  // The address drops the ask once a note opens, so the tab remembers it across a reload
  const KEY = 'hatch:e2e-cards'
  try {
    if (/[?&](welcome|cards)\b/.test(search)) sessionStorage.setItem(KEY, '1')
    return sessionStorage.getItem(KEY) !== '1'
  } catch {
    return !/[?&](welcome|cards)\b/.test(search)
  }
}

/** Keeps a device's card memory, notices finished steps and picks the card */
export class Cards {
  private memory: CardMemory
  private shown: string | null = null
  private view: CardView = EMPTY
  private listeners = new Set<() => void>()
  private notes = { version: -1, count: 0 }
  readonly hidden: boolean

  constructor(
    private host: CardHost,
    readonly defs: readonly CardDef[],
    opts: { now?: () => number; hidden?: boolean } = {},
  ) {
    this.now = opts.now ?? Date.now
    this.hidden = opts.hidden ?? hiddenInTests()
    const raw = host.platform.settings.get<unknown>(KEY, null)
    this.memory = readMemory(raw, this.now())
    if (!raw) this.save()
    host.subscribe(this.refresh)
    this.refresh()
  }
  private now: () => number

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  current = (): CardView => this.view

  /** Notes in the open vault, counted again only when the index changes */
  noteCount(): number {
    const s = this.host.state
    if (this.notes.version !== s.indexVersion) this.notes = { version: s.indexVersion, count: s.vault?.allNotes().length ?? 0 }
    return this.notes.count
  }

  private context(): CardContext {
    return { state: this.host.state, memory: this.memory, now: this.now(), notes: this.noteCount() }
  }

  private save() {
    this.host.platform.settings.set(KEY, this.memory)
  }

  private update(patch: Partial<CardMemory>) {
    this.memory = { ...this.memory, ...patch }
    this.save()
    this.refresh()
  }

  /** Remember steps that are done now, then pick the card */
  refresh = () => {
    if (this.hidden) return
    const ctx = this.context()
    let done = this.memory.done
    for (const def of this.defs) {
      if (def.kind !== 'guide' || !applies(def, ctx)) continue
      const have = done[def.id] ?? []
      const add = def.steps.filter((s) => !have.includes(s.id) && s.done(ctx)).map((s) => s.id)
      if (add.length) done = { ...done, [def.id]: [...have, ...add] }
    }
    if (done !== this.memory.done) {
      this.memory = { ...this.memory, done }
      this.save()
    }
    const card = pickCard(this.defs, { ...ctx, memory: this.memory }, this.shown)
    this.shown = card?.id ?? null
    const finished = card?.kind === 'guide' ? new Set(this.memory.done[card.id] ?? []) : EMPTY.done
    const folded = !!card && this.memory.folded.includes(card.id)
    const prev = this.view
    if (prev.card === card && prev.folded === folded && prev.done.size === finished.size) return
    this.view = card ? { card, done: finished, folded } : EMPTY
    for (const fn of this.listeners) fn()
  }

  /** The person answered the start screen: guides that wait for it can show */
  begin(how: string) {
    if (this.memory.started) return
    this.update({ started: how, notesAtStart: this.noteCount() })
  }

  /** Mark a step done when it's pressed, for steps that can't be seen happening */
  finish(guide: string, step: string) {
    const have = this.memory.done[guide] ?? []
    if (!have.includes(step)) this.update({ done: { ...this.memory.done, [guide]: [...have, step] } })
  }

  dismiss(id: string) {
    this.shown = null
    if (!this.memory.dismissed.includes(id)) this.update({ dismissed: [...this.memory.dismissed, id] })
  }

  /** Bring a dismissed card back */
  restore(id: string) {
    this.update({ dismissed: this.memory.dismissed.filter((d) => d !== id) })
  }

  /** A hidden guide that still has steps to do, which the person can bring back */
  restorable(def: CardDef): boolean {
    if (def.kind !== 'guide' || !this.memory.dismissed.includes(def.id)) return false
    const ctx = this.context()
    return applies(def, { ...ctx, memory: { ...ctx.memory, dismissed: [] } }) && finishedSteps(def, ctx).size < liveSteps(def, ctx.state).length
  }

  fold(id: string, folded: boolean) {
    const rest = this.memory.folded.filter((f) => f !== id)
    this.update({ folded: folded ? [...rest, id] : rest })
  }
}

const byStore = new WeakMap<CardHost, Cards>()

/** The cards for this store, made the first time it's asked for */
export function cardsFor(store: CardHost, defs: () => readonly CardDef[]): Cards {
  let c = byStore.get(store)
  if (!c) {
    c = new Cards(store, defs())
    byStore.set(store, c)
  }
  return c
}

export function useCardView(cards: Cards): CardView {
  return useSyncExternalStore(cards.subscribe, cards.current)
}
