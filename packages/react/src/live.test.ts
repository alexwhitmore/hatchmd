import { describe, expect, it } from 'vitest'
import { type LivePeer, LiveHub, type LiveTransport } from './live.ts'

/** Transports that reach each other, like tabs on one device */
function wire() {
  const ends = new Set<{ key: string; fns: Set<(d: string, f: LivePeer) => void> }>()
  let opened = 0
  let closed = 0
  const connect = (key: string): LiveTransport => {
    const me = { key, fns: new Set<(d: string, f: LivePeer) => void>() }
    ends.add(me)
    opened++
    return {
      send: (d) => {
        for (const e of ends) if (e !== me && e.key === key) for (const fn of e.fns) fn(d, { id: 'x', name: 'X', self: false })
      },
      onMessage: (fn) => {
        me.fns.add(fn)
        return () => void me.fns.delete(fn)
      },
      close: () => {
        closed++
        ends.delete(me)
      },
    }
  }
  return { connect, counts: () => ({ opened, closed }), raw: (key: string, data: string) => connect(key).send(data) }
}

describe('live hints', () => {
  it('reach the other end on the same key, and only there', () => {
    const w = wire()
    const a = new LiveHub(w.connect)
    const b = new LiveHub(w.connect)
    const got: unknown[] = []
    const other: unknown[] = []
    b.join('v:chat:general', (h) => got.push(h))
    b.join('v:chat:random', (h) => other.push(h))
    a.join('v:chat:general', () => {}).send({ t: 'typing', by: 'Alex' })
    expect(got).toEqual([{ t: 'typing', by: 'Alex' }])
    expect(other).toEqual([])
  })

  it('share one connection per key, closed when the last one leaves', () => {
    const w = wire()
    const hub = new LiveHub(w.connect)
    const one = hub.join('k', () => {})
    const two = hub.join('k', () => {})
    expect(w.counts()).toEqual({ opened: 1, closed: 0 })
    one.leave()
    one.leave()
    expect(w.counts().closed).toBe(0)
    two.leave()
    expect(w.counts().closed).toBe(1)
  })

  it('drop anything that is not a hint: the other end is not trusted', () => {
    const w = wire()
    const hub = new LiveHub(w.connect)
    const got: unknown[] = []
    hub.join('k', (h) => got.push(h))
    for (const bad of ['nope', '{"t":"typing"}', '{"t":"move","by":"A","path":"x"}', '{"t":"eval","by":"A"}', JSON.stringify({ t: 'typing', by: 'A'.repeat(600) }), 'x'.repeat(5000)]) w.raw('k', bad)
    w.raw('k', '{"t":"move","by":"Sam","path":"Projects/W/A.md","status":"Done","extra":1}')
    expect(got).toEqual([{ t: 'move', by: 'Sam', path: 'Projects/W/A.md', status: 'Done' }])
  })
})
