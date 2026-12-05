import { describe, expect, it } from 'vitest'
import { CanvasParseError, edgePath, parseCanvas, serializeCanvas } from './index.ts'

describe('JSON Canvas', () => {
  it('keeps fields it does not know about', () => {
    const src = JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Hi', x: 0, y: 0, width: 100, height: 50, custom: { keep: true } }], edges: [], meta: 1 })
    const doc = parseCanvas(src)
    expect(JSON.parse(serializeCanvas(doc))).toEqual(JSON.parse(src))
  })
  it('shows only what it understands, but saves everything back', () => {
    const src = {
      nodes: [{ id: 'a', type: 'text', text: 'x', x: 0.5, y: 0, width: 10, height: 10 }, { type: 'text' }, { id: 'b', type: 'mystery', x: 1, y: 2 }],
      edges: [
        { id: 'e', fromNode: 'a', toNode: 'b' },
        { id: 'f', fromNode: 'a', toNode: 'gone' },
      ],
    }
    const doc = parseCanvas(JSON.stringify(src))
    expect(doc.nodes.map((n) => n.id)).toEqual(['a'])
    expect(doc.edges).toEqual([])
    const back = JSON.parse(serializeCanvas(doc))
    expect(back.nodes).toEqual(src.nodes)
    expect(back.edges).toEqual([src.edges[0]])
    // Removing the card it hangs off drops the hidden edge too
    expect(JSON.parse(serializeCanvas({ ...doc, nodes: [] })).edges).toEqual([])
  })
  it('refuses text that is not a canvas instead of calling it empty', () => {
    expect(() => parseCanvas('not json')).toThrow(CanvasParseError)
    expect(() => parseCanvas('null')).toThrow(CanvasParseError)
    expect(() => parseCanvas('<<<<<<< HEAD')).toThrow(CanvasParseError)
    expect(parseCanvas('').nodes).toEqual([])
  })
  it('routes edges from the facing sides', () => {
    const a = { id: 'a', type: 'text' as const, text: '', x: 0, y: 0, width: 100, height: 50 }
    const b = { id: 'b', type: 'text' as const, text: '', x: 300, y: 0, width: 100, height: 50 }
    const p = edgePath(a, b, {})
    expect(p.d.startsWith('M100,25')).toBe(true)
    expect(p.end).toEqual({ x: 300, y: 25 })
  })
})
