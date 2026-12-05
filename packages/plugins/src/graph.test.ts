import { describe, expect, it, vi } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildGraph, settle, tick } from './graphView.ts'

const reader = (v: Vault) => ({ notes: () => v.allNotes(), resolveLink: (t: string, f?: string) => v.resolveLink(t, f) }) as never

describe('graph', () => {
  it('builds the neighbourhood of a note, or the whole vault', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'A.md': '[[B]] [[C]]', 'B.md': '[[D]]', 'C.md': '', 'D.md': '[[E]]', 'E.md': '', 'Lone.md': '' }))
    const near = buildGraph(reader(v), 'A.md', 1)
    expect(near.nodes.map((n) => n.id).sort()).toEqual(['A.md', 'B.md', 'C.md'])
    expect(near.edges).toHaveLength(2)
    expect(buildGraph(reader(v), 'A.md', 2).nodes).toHaveLength(4)
    const all = buildGraph(reader(v), null, 0)
    expect(all.nodes).toHaveLength(6)
    expect(all.nodes.find((n) => n.id === 'A.md')!.degree).toBe(2)
  })
  it('settles a 2,000 note layout quickly', async () => {
    const seed = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`n${i}.md`, `[[n${(i * 7) % 2000}]] [[n${(i + 1) % 2000}]]`]))
    const v = await Vault.open(new MemoryFileSystem(seed))
    const g = buildGraph(reader(v), null, 0)
    const t0 = performance.now()
    for (let i = 0; i < 60; i++) tick(g, 1)
    const perTick = (performance.now() - t0) / 60
    expect(perTick).toBeLessThan(16)
    expect(g.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true)
  })
  it('settles before it is shown: one more step barely moves anything', async () => {
    const seed = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`n${i}.md`, `[[n${(i * 7) % 60}]] [[n${(i + 1) % 60}]]`]))
    const v = await Vault.open(new MemoryFileSystem(seed))
    const g = buildGraph(reader(v), 'n0.md', 2)
    const r = settle(g)
    expect(r.settled).toBe(true)
    expect(g.nodes.every((n) => n.vx === 0 && n.vy === 0)).toBe(true)
    const before = g.nodes.map((n) => [n.x, n.y])
    tick(g, r.alpha)
    const worst = Math.max(...g.nodes.map((n, i) => Math.hypot(n.x - before[i]![0]!, n.y - before[i]![1]!)))
    expect(worst).toBeLessThan(1)
  })
  it('stops when its time runs out, without leaving notes in motion', async () => {
    const seed = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`n${i}.md`, `[[n${(i * 7) % 800}]]`]))
    const v = await Vault.open(new MemoryFileSystem(seed))
    const g = buildGraph(reader(v), null, 0)
    const r = settle(g, { budgetMs: 0 })
    expect(r.settled).toBe(false)
    expect(r.ticks).toBe(1)
    expect(g.nodes.every((n) => n.vx === 0 && n.vy === 0)).toBe(true)
  })
  it('checks its time after every tick', async () => {
    const seed = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`n${i}.md`, `[[n${(i * 7) % 800}]]`]))
    const v = await Vault.open(new MemoryFileSystem(seed))
    const g = buildGraph(reader(v), null, 0)
    const now = vi.spyOn(performance, 'now')
    let t = 0
    now.mockImplementation(() => (t += 10))
    const r = settle(g, { budgetMs: 25 })
    now.mockRestore()
    expect(r.ticks).toBeLessThanOrEqual(3)
    expect(r.settled).toBe(false)
  })
  it('keeps notes where they were and starts new ones beside a neighbour', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'A.md': '[[B]] [[C]]', 'B.md': '[[D]]', 'C.md': '', 'D.md': '[[E]]', 'E.md': '', 'Lone.md': '' }))
    const first = buildGraph(reader(v), 'A.md', 1)
    settle(first)
    const prev = new Map(first.nodes.map((n) => [n.id, { x: n.x + 500, y: n.y - 200 }]))
    const next = buildGraph(reader(v), 'B.md', 2, prev)
    expect(next.nodes.map((n) => n.id).sort()).toEqual(['A.md', 'B.md', 'C.md', 'D.md', 'E.md'])
    for (const id of ['A.md', 'B.md', 'C.md']) {
      const n = next.nodes[next.byId.get(id)!]!
      expect([n.x, n.y]).toEqual([prev.get(id)!.x, prev.get(id)!.y])
    }
    const at = (id: string) => next.nodes[next.byId.get(id)!]!
    // D hangs off B, and E off D, which had no place until D got one
    expect(Math.hypot(at('D.md').x - at('B.md').x, at('D.md').y - at('B.md').y)).toBeLessThan(30)
    expect(Math.hypot(at('E.md').x - at('D.md').x, at('E.md').y - at('D.md').y)).toBeLessThan(30)
    // Nothing carried over: the old layout from scratch, centred on the open note
    const fresh = buildGraph(reader(v), 'B.md', 1, new Map([['Gone.md', { x: 9, y: 9 }]]))
    expect([at('B.md').x === 0, fresh.nodes[fresh.byId.get('B.md')!]!.x]).toEqual([false, 0])
  })
})
