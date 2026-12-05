import { describe, expect, it } from 'vitest'
import { type Announcement, type CardDef, type CardHost, Cards, type Guide, freshMemory, pickCard, readMemory } from './cards.ts'
import type { AppState } from './store.ts'

const step = (id: string, done: (s: AppState) => boolean = () => false) => ({ id, label: id, done: (c: { state: AppState }) => done(c.state), run: () => {} })

const guide: Guide = {
  kind: 'guide',
  id: 'start',
  title: 'Get started',
  steps: [step('search', (s) => s.paletteOpen), step('theme', (s) => s.settingsTab === 'appearance')],
  when: (c) => c.memory.started !== null,
}
const news: Announcement = { kind: 'announcement', id: 'news', title: 'Slides', body: 'Present any note.', from: '2026-12-01', until: '2026-12-31' }
const DEC_10 = Date.parse('2026-12-10')

/** A store with just what cards read, and settings in memory */
function host(patch: Partial<AppState> = {}) {
  const saved = new Map<string, unknown>()
  const listeners = new Set<() => void>()
  const h = {
    state: { paletteOpen: false, settingsOpen: false, settingsTab: '', panel: null, indexVersion: 0, vault: null, ...patch } as unknown as AppState,
    platform: { settings: { get: <T>(k: string, f: T) => (saved.has(k) ? (saved.get(k) as T) : f), set: (k: string, v: unknown) => saved.set(k, structuredClone(v)) } },
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    change(p: Partial<AppState>) {
      h.state = { ...h.state, ...p }
      for (const fn of listeners) fn()
    },
    saved,
  }
  return h
}
const make = (h: ReturnType<typeof host>, defs: CardDef[] = [guide, news], now = DEC_10) => new Cards(h as unknown as CardHost, defs, { now: () => now, hidden: false })

describe('sidebar cards', () => {
  it('shows nothing until the start screen is answered, then the guide', () => {
    const h = host()
    const cards = make(h, [guide], DEC_10)
    expect(cards.current().card).toBeNull()
    cards.begin('notes')
    expect(cards.current().card?.id).toBe('start')
  })

  it('checks a step off when the person does it anywhere, and remembers it', () => {
    const h = host()
    const cards = make(h, [guide])
    cards.begin('notes')
    h.change({ paletteOpen: true })
    h.change({ paletteOpen: false })
    expect([...cards.current().done]).toEqual(['search'])
    // Another launch reads it back
    expect([...make(h, [guide]).current().done]).toEqual(['search'])
  })

  it('keeps a finished guide on screen until the app opens again', () => {
    const h = host()
    const cards = make(h, [guide])
    cards.begin('notes')
    h.change({ paletteOpen: true, settingsTab: 'appearance' })
    expect(cards.current().card?.id).toBe('start')
    expect(cards.current().done.size).toBe(2)
    expect(make(h, [guide]).current().card).toBeNull()
  })

  it('shows one card at a time, guides first, and a hidden one stays hidden', () => {
    const h = host()
    // Here since before the news
    h.saved.set('cards', { ...freshMemory(Date.parse('2026-11-01')), started: 'notes' })
    const cards = make(h)
    expect(cards.current().card?.id).toBe('start')
    cards.dismiss('start')
    expect(cards.current().card?.id).toBe('news')
    expect(cards.restorable(guide)).toBe(true)
    cards.dismiss('news')
    expect(cards.current().card).toBeNull()
    expect(make(h).current().card).toBeNull()
    cards.restore('start')
    expect(cards.current().card?.id).toBe('start')
  })

  it('shows news only in its dates, and only to people who were already here', () => {
    const before = { memory: freshMemory(Date.parse('2026-11-01')), notes: 0, state: {} as AppState }
    expect(pickCard([news], { ...before, now: DEC_10 })?.id).toBe('news')
    expect(pickCard([news], { ...before, now: Date.parse('2026-11-30') })).toBeNull()
    expect(pickCard([news], { ...before, now: Date.parse('2027-01-01') })).toBeNull()
    const newcomer = { ...before, memory: freshMemory(Date.parse('2026-12-05')), now: DEC_10 }
    expect(pickCard([news], newcomer)).toBeNull()
  })

  it('folds a guide to its title', () => {
    const h = host()
    const cards = make(h, [guide])
    cards.begin('notes')
    cards.fold('start', true)
    expect(cards.current().folded).toBe(true)
    expect(make(h, [guide]).current().folded).toBe(true)
  })

  it('reads settings it does not recognize as a fresh start', () => {
    expect(readMemory('nonsense', 5)).toEqual(freshMemory(5))
    expect(readMemory({ dismissed: ['a', 3], done: { g: ['x', null] } }, 5)).toMatchObject({ dismissed: ['a'], done: { g: ['x'] } })
  })

  it('a pressed step that cannot be seen happening is marked by hand', () => {
    const h = host()
    const cards = make(h, [guide])
    cards.begin('notes')
    cards.finish('start', 'theme')
    expect([...cards.current().done]).toEqual(['theme'])
  })
})
