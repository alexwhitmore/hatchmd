import { describe, expect, it } from 'vitest'
import { canRedo, canUndo, emptyHistory, parseCanvas, recordHistory, redoHistory, sameCanvas, serializeCanvas, undoHistory, type CanvasDoc } from './index.ts'

describe('history', () => {
  it('undoes and redoes in order', () => {
    let h = emptyHistory<number>()
    expect(canUndo(h)).toBe(false)
    expect(undoHistory(h, 0)).toBeNull()
    h = recordHistory(h, 0) // 0 -> 1
    h = recordHistory(h, 1) // 1 -> 2
    const u1 = undoHistory(h, 2)!
    expect(u1.value).toBe(1)
    const u2 = undoHistory(u1.history, u1.value)!
    expect(u2.value).toBe(0)
    expect(canUndo(u2.history)).toBe(false)
    const r1 = redoHistory(u2.history, u2.value)!
    expect(r1.value).toBe(1)
    const r2 = redoHistory(r1.history, r1.value)!
    expect(r2.value).toBe(2)
    expect(canRedo(r2.history)).toBe(false)
    expect(redoHistory(r2.history, 2)).toBeNull()
    expect(r2.history.past).toEqual([0, 1])
  })
  it('a new change drops what was undone', () => {
    let h = recordHistory(recordHistory(emptyHistory<string>(), 'a'), 'b')
    h = undoHistory(h, 'c')!.history
    expect(canRedo(h)).toBe(true)
    h = recordHistory(h, 'b')
    expect(canRedo(h)).toBe(false)
    expect(h.past).toEqual(['a', 'b'])
  })
  it('keeps a bounded number of steps, dropping the oldest', () => {
    let h = emptyHistory<number>(3)
    for (let i = 0; i < 10; i++) h = recordHistory(h, i)
    expect(h.past).toEqual([7, 8, 9])
    let d = emptyHistory<number>()
    for (let i = 0; i < 500; i++) d = recordHistory(d, i)
    expect(d.past).toHaveLength(200)
    expect(d.past[199]).toBe(499)
  })
  it('skips changes that changed nothing', () => {
    const h = emptyHistory<{ n: number }>()
    const a = { n: 1 }
    expect(recordHistory(h, a, a)).toBe(h)
    expect(recordHistory(h, a, { n: 1 }, (x, y) => x.n === y.n)).toBe(h)
    expect(recordHistory(h, a, { n: 2 }, (x, y) => x.n === y.n).past).toEqual([a])
  })
  it('never mutates a history it was given', () => {
    const h0 = Object.freeze({ past: Object.freeze([1]), future: Object.freeze([3]), limit: 5 })
    expect(() => {
      recordHistory(h0, 2)
      undoHistory(h0, 2)
      redoHistory(h0, 2)
    }).not.toThrow()
    expect(h0.past).toEqual([1])
    expect(h0.future).toEqual([3])
  })
  it('restores a canvas with the parts Hatch does not show still attached', () => {
    const src = {
      nodes: [
        { id: 'a', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, custom: 1 },
        { id: 'm', type: 'mystery', x: 1, y: 2 },
      ],
      edges: [{ id: 'e', fromNode: 'a', toNode: 'm' }],
      meta: { keep: true },
    }
    const d0 = parseCanvas(JSON.stringify(src))
    // Edits copy the board the way the view does
    const d1: CanvasDoc = { ...d0, nodes: d0.nodes.map((n) => ({ ...n, x: 40 })) }
    const d2: CanvasDoc = { ...d1, nodes: [] }
    let h = recordHistory(recordHistory(emptyHistory<CanvasDoc>(), d0, d1, sameCanvas), d1, d2, sameCanvas)
    const back = undoHistory(h, d2)!
    h = back.history
    expect(back.value).toBe(d1)
    const first = undoHistory(h, back.value)!
    expect(JSON.parse(serializeCanvas(first.value))).toEqual(src)
    expect(serializeCanvas(redoHistory(first.history, first.value)!.value)).toBe(serializeCanvas(d1))
    // A move there and back is not a step
    expect(recordHistory(h, d0, { ...d1, nodes: d1.nodes.map((n) => ({ ...n, x: 0 })) }, sameCanvas)).toBe(h)
  })
})
