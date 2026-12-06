import type { UserId } from '@hatch/api'
import { describe, expect, it } from 'vitest'
import { createLive, createTickets, LIVE_LIMITS, type ServerMsg } from './live.ts'

const ROOM = 'room-abcdefgh'
function setup(budget?: Parameters<typeof createLive>[0]['budget']) {
  const live = createLive({ canUse: (user, vault) => vault === `v-${user}` || (vault === 'v-shared' && user !== 'eve'), budget })
  const make = (user: string, name: string = user) => {
    const inbox: ServerMsg[] = []
    const conn = live.connect(user as UserId, name, (m) => inbox.push(m))!
    const send = (m: object) => live.handle(conn, JSON.stringify(m))
    const last = (t: string) => [...inbox].reverse().find((m) => m.t === t) as Record<string, unknown> | undefined
    return { conn, inbox, send, last }
  }
  return { live, make }
}

describe('live rooms', () => {
  it('sends out people who lose access, when asked to check again', () => {
    const allowed = new Set(['ann', 'bob'])
    const live = createLive({ canUse: (user) => allowed.has(user) })
    const inbox: Record<string, ServerMsg[]> = { ann: [], bob: [] }
    const ann = live.connect('ann' as UserId, 'Ann', (m) => inbox.ann!.push(m))!
    const bob = live.connect('bob' as UserId, 'Bob', (m) => inbox.bob!.push(m))!
    live.handle(ann, JSON.stringify({ t: 'join', room: ROOM, vault: 'v1' }))
    live.handle(bob, JSON.stringify({ t: 'join', room: ROOM, vault: 'v1' }))
    allowed.delete('bob')
    live.recheck('v2')
    expect(bob.rooms.size).toBe(1)
    live.recheck('v1')
    expect(bob.rooms.size).toBe(0)
    expect(inbox.bob!.at(-1)).toMatchObject({ t: 'error', message: 'No such vault', room: ROOM })
    expect(ann.rooms.size).toBe(1)
    // Steps from the removed person go nowhere
    expect(live.handle(bob, JSON.stringify({ t: 'steps', room: ROOM, vault: 'v1', version: 0, steps: ['x'], client: 'c' }))).toBe(true)
    expect(inbox.ann!.some((m) => m.t === 'steps')).toBe(false)
  })

  it('the first person seeds once someone else arrives, and later ones start from that snapshot', () => {
    const { make } = setup()
    const a = make('ann')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    // Alone: nothing to share yet
    expect(a.last('seed')).toBeUndefined()
    const b = make('bob')
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    expect(a.last('seed')).toBeTruthy()
    expect(b.last('joined')).toBeUndefined()
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    expect(b.last('joined')).toMatchObject({ version: 0, snapshot: 'DOC', steps: [] })
    expect(a.last('peers')).toMatchObject({ leader: a.conn.id })
  })

  it('orders steps: accepted at the current version, refused otherwise', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['s1', 's2'], client: 'ca' })
    expect(b.last('steps')).toMatchObject({
      version: 0,
      steps: [
        { data: 's1', client: 'ca' },
        { data: 's2', client: 'ca' },
      ],
    })
    expect(a.last('steps')).toBeTruthy()
    b.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['x'], client: 'cb' })
    expect(b.last('behind')).toMatchObject({ version: 2 })
    b.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 2, steps: ['x'], client: 'cb' })
    expect(a.last('steps')).toMatchObject({ version: 2 })
    // A late joiner gets the snapshot and every step since
    const c = make('ann')
    c.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    expect((c.last('joined')!.steps as unknown[]).length).toBe(3)
  })

  it('keeps vaults apart and checks access', () => {
    const { make } = setup()
    const eve = make('eve')
    eve.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    expect(eve.last('error')).toMatchObject({ message: 'No such vault' })
    eve.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['x'], client: 'e' })
    expect(eve.last('resync')).toBeTruthy()
    const ann = make('ann')
    ann.send({ t: 'join', room: ROOM, vault: 'v-ann' })
    eve.send({ t: 'join', room: ROOM, vault: 'v-eve' })
    // Same room id, different vaults: two rooms of one each
    expect(eve.last('peers')).toMatchObject({ peers: [{ name: 'eve' }] })
    expect(ann.last('peers')).toMatchObject({ peers: [{ name: 'ann' }] })
  })

  it('someone else seeds if the first person leaves first', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    const c = make('cat')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    c.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'leave', room: ROOM, vault: 'v-shared' })
    expect(b.last('seed')).toBeTruthy()
    b.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'B' })
    expect(b.last('peers')).toMatchObject({ leader: b.conn.id })
    expect(c.last('joined')).toMatchObject({ snapshot: 'B' })
  })

  it('rooms close when everyone leaves', () => {
    const { live, make } = setup()
    const a = make('ann')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    expect(live.rooms.size).toBe(1)
    live.disconnect(a.conn)
    expect(live.rooms.size).toBe(0)
  })

  it('passes presence and note settings to the others only', () => {
    const { make } = setup()
    const a = make('ann', 'Ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    a.send({ t: 'presence', room: ROOM, vault: 'v-shared', data: 'cursor' })
    expect(b.last('presence')).toMatchObject({ name: 'Ann', data: 'cursor' })
    expect(a.last('presence')).toBeUndefined()
    a.send({ t: 'meta', room: ROOM, vault: 'v-shared', data: 'fm' })
    expect(b.last('meta')).toMatchObject({ data: 'fm' })
    const c = make('bob')
    c.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    expect(c.last('joined')).toMatchObject({ meta: 'fm' })
  })

  it('refuses floods, oversized messages and junk', () => {
    const { live, make } = setup()
    const a = make('ann')
    expect(a.send({ t: 'join', room: 'x', vault: 'v-ann' })).toBe(true)
    expect(a.last('error')).toMatchObject({ message: 'Bad message' })
    expect(live.handle(a.conn, 'not json')).toBe(false)
    expect(live.handle(a.conn, 'x'.repeat(LIVE_LIMITS.message + 1))).toBe(false)
    let open = true
    for (let i = 0; i < LIVE_LIMITS.rate + 5 && open; i++) open = a.send({ t: 'presence', room: ROOM, vault: 'v-ann', data: '' })
    expect(open).toBe(false)
    const many = Array.from({ length: LIVE_LIMITS.connsPerUser }, () => live.connect('zed' as UserId, 'z', () => {}))
    expect(many.every(Boolean)).toBe(true)
    expect(live.connect('zed' as UserId, 'z', () => {})).toBeNull()
  })

  it('only the leader can say what was saved, and pings get pongs', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    b.send({ t: 'saved', room: ROOM, vault: 'v-shared', data: 'fake' })
    expect(a.last('saved')).toBeUndefined()
    a.send({ t: 'saved', room: ROOM, vault: 'v-shared', data: 'real' })
    expect(b.last('saved')).toMatchObject({ data: 'real' })
    b.send({ t: 'ping' })
    expect(b.last('pong')).toBeTruthy()
  })

  it('caps the step log by bytes', () => {
    const { live, make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    const big = 'x'.repeat(LIVE_LIMITS.step)
    expect(a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: [big + 'x'], client: 'c' })).toBe(true)
    expect(b.last('steps')).toBeUndefined()
    let v = 0
    for (let i = 0; i < 200 && live.rooms.size; i++) {
      a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: v, steps: [big], client: 'c' })
      v++
    }
    expect(live.rooms.size).toBe(0)
    expect(b.last('resync')).toBeTruthy()
  })

  it('plugin channels relay to the others only, keep nothing and never mix with note rooms', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared', kind: 'channel' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared', kind: 'channel' })
    // No document to agree on: nobody is asked for one
    expect(a.last('seed')).toBeUndefined()
    expect(b.last('peers')).toMatchObject({ peers: [{ name: 'ann' }, { name: 'bob' }] })
    a.send({ t: 'cast', room: ROOM, vault: 'v-shared', data: 'hello' })
    expect(b.last('cast')).toMatchObject({ data: 'hello', from: a.conn.id, name: 'ann' })
    expect(a.last('cast')).toBeUndefined()
    // Too big, or note messages on a channel: dropped
    a.send({ t: 'cast', room: ROOM, vault: 'v-shared', data: 'x'.repeat(LIVE_LIMITS.cast + 1) })
    a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['s'], client: 'c' })
    a.send({ t: 'presence', room: ROOM, vault: 'v-shared', data: 'p' })
    expect(b.inbox.filter((m) => m.t === 'cast')).toHaveLength(1)
    expect(b.last('steps')).toBeUndefined()
    expect(b.last('presence')).toBeUndefined()
    // A note room with the same id can't be joined, and a cast never reaches a note room
    const c = make('cat')
    c.send({ t: 'join', room: 'room-notenote', vault: 'v-cat' })
    c.send({ t: 'cast', room: 'room-notenote', vault: 'v-cat', data: 'x' })
    const d = make('cat', 'cat2')
    d.send({ t: 'join', room: 'room-notenote', vault: 'v-cat', kind: 'channel' })
    expect(d.last('error')).toMatchObject({ message: 'No such room' })
    expect(c.inbox.some((m) => m.t === 'cast')).toBe(false)
  })

  it('tickets work once and expire', async () => {
    const t = createTickets(20)
    const k = t.issue('ann' as UserId, 'Ann')
    expect(t.redeem(k)).toEqual({ userId: 'ann', name: 'Ann', sessionId: null })
    expect(t.redeem(k)).toBeNull()
    const k2 = t.issue('ann' as UserId, 'Ann')
    await new Promise((r) => {
      setTimeout(r, 30)
    })
    expect(t.redeem(k2)).toBeNull()
  })
})

describe('live sockets and sign-in', () => {
  it('closes a socket once the device it was opened from is signed out', async () => {
    const { serve } = await import('@hono/node-server')
    const { WebSocketServer } = await import('ws')
    const { createAccountClient } = await import('@hatch/account')
    const { testApp } = await import('./testing.ts')
    const { createSyncStore } = await import('./sync.ts')
    const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), mailer: { configured: false, from: '', send: async () => {} } }), { origin: 'http://localhost:5173' })
    let token: string | null = null
    const client = createAccountClient({ baseUrl: 'http://localhost:8787', fetch: t.fetch, tokens: { get: () => token, set: (v) => void (token = v) } })
    await client.signUpEmail('', 'live@example.com', 'password-1234')
    const res = await t.fetch('http://localhost:8787/api/live/ticket', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' })
    const { ticket } = (await res.json()) as { ticket: string }
    const wss = new WebSocketServer({ noServer: true })
    const server = serve({ fetch: t.app.fetch, port: 0, websocket: { server: wss } })
    await new Promise<void>((done) => {
      server.once('listening', () => done())
    })
    const port = (server.address() as { port: number }).port
    try {
      const ws = new WebSocket(`ws://localhost:${port}/api/live?ticket=${ticket}`)
      await new Promise<void>((done, fail) => {
        ws.onopen = () => done()
        ws.onerror = () => fail(new Error('no socket'))
      })
      const closed = new Promise<number>((done) => {
        ws.onclose = (e) => done(e.code)
      })
      await t.schedule.run('live idle check')
      expect(ws.readyState).toBe(WebSocket.OPEN)
      t.db.prepare(`delete from session`).run()
      await t.schedule.run('live idle check')
      expect(await closed).toBe(4401)
    } finally {
      wss.close()
      server.close()
    }
  })
})

describe('live room memory', () => {
  it('keeps nothing once a room is down to one person, and starts fresh when someone joins again', () => {
    const { live, make } = setup()
    const a = make('ann')
    const b = make('ann')
    a.send({ t: 'join', room: ROOM, vault: 'v-ann' })
    b.send({ t: 'join', room: ROOM, vault: 'v-ann' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-ann', version: 0, data: 'DOC' })
    a.send({ t: 'steps', room: ROOM, vault: 'v-ann', version: 0, steps: ['s1'], client: 'ca' })
    expect(live.held('ann')).toBe(5 + LIVE_LIMITS.stepCost)
    b.send({ t: 'leave', room: ROOM, vault: 'v-ann' })
    expect(live.held()).toBe(0)
    a.inbox.length = 0
    const c = make('ann')
    c.send({ t: 'join', room: ROOM, vault: 'v-ann' })
    expect(a.last('seed')).toBeTruthy()
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-ann', version: 0, data: 'DOC2' })
    expect(c.last('joined')).toMatchObject({ version: 0, snapshot: 'DOC2', steps: [] })
  })

  it('keeps room for everyone else when a few accounts hold all they may', () => {
    const unit = 10_000
    // Each account may hold 5 units; 1 comes from its own reserve; the shared rest fits 8
    const { live, make } = setup({ bytesPerUser: 5 * unit + 1000, bytesReserved: unit + 500, bytesReserves: 20 * unit, bytesTotal: 8 * unit })
    const doc = 'x'.repeat(unit)
    const seed = (user: string, rooms: number) => {
      let refused = 0
      const a = make(user)
      const b = make(user)
      for (let i = 0; i < rooms; i++) {
        const room = `${user}-room-${String(i).padStart(4, '0')}`
        a.send({ t: 'join', room, vault: `v-${user}` })
        b.send({ t: 'join', room, vault: `v-${user}` })
        a.inbox.length = 0
        a.send({ t: 'snapshot', room, vault: `v-${user}`, version: 0, data: doc })
        if (a.last('error')) refused++
      }
      return refused
    }
    // Two heavy accounts fill the shared part
    seed('ann', 5)
    seed('bob', 5)
    expect(seed('cat', 2)).toBe(1) // its reserve, then nothing shared is left
    // Someone new still gets their reserve
    expect(seed('dan', 1)).toBe(0)
    expect(live.held('dan')).toBe(unit)
  })

  it('caps what one account holds across rooms, and gives it back when rooms close', () => {
    const { live, make } = setup()
    const big = 'x'.repeat(LIVE_LIMITS.message - 200)
    const rooms = Math.ceil(LIVE_LIMITS.bytesPerUser / big.length) + 2
    expect(rooms).toBeLessThanOrEqual(LIVE_LIMITS.roomsPerConn)
    // Two connections of one account seed room after room
    const a = make('ann')
    const b = make('ann')
    let refused = 0
    for (let i = 0; i < rooms; i++) {
      const room = `room-${String(i).padStart(8, '0')}`
      a.send({ t: 'join', room, vault: 'v-ann' })
      b.send({ t: 'join', room, vault: 'v-ann' })
      a.inbox.length = 0
      a.send({ t: 'snapshot', room, vault: 'v-ann', version: 0, data: big })
      if (a.last('error')) refused++
    }
    expect(refused).toBeGreaterThan(0)
    expect(live.held('ann')).toBeLessThanOrEqual(LIVE_LIMITS.bytesPerUser)
    live.disconnect(a.conn)
    live.disconnect(b.conn)
    expect(live.held()).toBe(0)
  })

  it('stops counting what someone sent once they leave a room others keep open', () => {
    const { live, make } = setup()
    const a = make('ann')
    const a2 = make('ann')
    const b = make('bob')
    for (const c of [a, a2, b]) c.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    b.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['s1'], client: 'cb' })
    expect(live.held('bob')).toBe(2 + LIVE_LIMITS.stepCost)
    b.send({ t: 'leave', room: ROOM, vault: 'v-shared' })
    expect(live.held('bob')).toBe(0)
    expect(live.held()).toBe(3 + 2 + LIVE_LIMITS.stepCost)
    live.disconnect(a.conn)
    live.disconnect(a2.conn)
    expect(live.held()).toBe(0)
  })

  it('keeps a few step labels per connection', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    for (let i = 0; i < LIVE_LIMITS.labelsPerConn; i++) a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: i, steps: [''], client: `c${i}` })
    b.inbox.length = 0
    a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: LIVE_LIMITS.labelsPerConn, steps: [''], client: 'one-too-many' })
    expect(b.last('steps')).toBeUndefined()
    a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: LIVE_LIMITS.labelsPerConn, steps: [''], client: 'c0' })
    expect(b.last('steps')).toBeTruthy()
  })

  it('refuses steps labelled as another connection', () => {
    const { make } = setup()
    const a = make('ann')
    const b = make('bob')
    a.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    b.send({ t: 'join', room: ROOM, vault: 'v-shared' })
    a.send({ t: 'snapshot', room: ROOM, vault: 'v-shared', version: 0, data: 'DOC' })
    a.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 0, steps: ['s1'], client: 'ca' })
    a.inbox.length = 0
    b.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 1, steps: ['fake'], client: 'ca' })
    expect(a.last('steps')).toBeUndefined()
    b.send({ t: 'steps', room: ROOM, vault: 'v-shared', version: 1, steps: ['real'], client: 'cb' })
    expect(a.last('steps')).toMatchObject({ steps: [{ data: 'real', client: 'cb' }] })
  })
})
