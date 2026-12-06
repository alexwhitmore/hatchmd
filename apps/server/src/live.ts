import { createHash, randomBytes } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { Context, Hono } from 'hono'
import { upgradeWebSocket } from '@hono/node-server'
import { type AppEnv, FEATURES, type ModuleContext, planRequired, type ServerModule } from './features.ts'
import { clientIp, rateLimit } from './mail.ts'
import type { SyncStore } from './sync.ts'
import { clock } from './clock.ts'
import { routes as contract, type UserId, type VaultId } from '@hatch/api'
import { api } from './api.ts'

/**
 * Live rooms for editing a note together. The server only puts changes in
 * order: it never reads them. Payloads are opaque strings, encrypted by the
 * clients for end-to-end encrypted vaults, and room ids are hashes, so the
 * server doesn't learn note names either.
 *
 * The protocol follows prosemirror-collab: a client sends steps made on top
 * of version N. If the room is at N they're accepted and sent to everyone,
 * the sender included, as confirmation. If not, they're refused and the
 * client tries again once it has caught up.
 *
 * Rooms live in memory. When everyone leaves, the room is gone and the note
 * file (saved and synced as usual) is the record.
 */

export const LIVE_LIMITS = {
  /** Biggest message a client may send (a snapshot) */
  message: 2 * 1024 * 1024,
  /** Biggest single step */
  step: 64 * 1024,
  /** Steps kept so a client that fell behind can catch up without a snapshot */
  log: 2000,
  /** Bytes of steps kept per room before everyone starts over from a snapshot */
  logBytes: 8 * 1024 * 1024,
  /** Rooms one connection can be in (notes and plugin channels) */
  roomsPerConn: 40,
  /** Biggest message on a plugin channel: a plugin sends 16 KB at most, which wrapped (quotes escaped) and sealed (base64) stays under this */
  cast: 64 * 1024,
  /** Connections one account can have open */
  connsPerUser: 20,
  /** Messages one connection may send per 10 seconds */
  rate: 1200,
  /** People in one room */
  peersPerRoom: 50,
  /** Bytes one account's snapshots, steps and note state may hold across every room while they're in it */
  bytesPerUser: 48 * 1024 * 1024,
  /** What each step costs on top of its text, so empty steps aren't free */
  stepCost: 64,
  /** Step labels one connection may own in a room */
  labelsPerConn: 4,
  /** Bytes every account may hold from its own reserve, whatever others hold: a few accounts at their limit can't stop everyone else */
  bytesReserved: 4 * 1024 * 1024,
  /** Bytes all those reserves may hold together */
  bytesReserves: 256 * 1024 * 1024,
  /** Bytes every room together may hold beyond the reserves */
  bytesTotal: 768 * 1024 * 1024,
}

/** The memory budgets, which tests can make small */
type LiveBudget = Pick<typeof LIVE_LIMITS, 'bytesPerUser' | 'bytesReserved' | 'bytesReserves' | 'bytesTotal'>

export interface LiveConn {
  id: string
  userId: UserId
  /** The sign-in this connection was opened with. Signing that device out closes the connection */
  sessionId: string | null
  name: string
  send(msg: ServerMsg): void
  /** Rooms this connection is in, by full key */
  rooms: Set<string>
  /** The note path a room was joined with (plain vaults), by full key, so access is checked again by path */
  paths: Map<string, string>
  /** Messages sent in the current window, for the rate limit */
  budget: { count: number; since: number }
  /** Last message from this connection, to drop ones that went quiet */
  seen: number
}

interface Step {
  data: string
  client: string
}

interface Room {
  key: string
  version: number
  /** The document as of `snapshotVersion`, from a client. Null until the first one arrives. */
  snapshot: string | null
  snapshotVersion: number
  /** Steps after the snapshot, oldest first */
  steps: Step[]
  stepBytes: number
  /** Last frontmatter or other note-level state, opaque */
  meta: string | null
  peers: Map<string, LiveConn>
  /** Who should save the note to the server while others watch (the longest-present peer) */
  leader: string | null
  /** A plugin's live channel: messages are relayed, nothing is kept, there is no document */
  channel: boolean
  /** Joiners waiting for the first snapshot */
  waiting: Set<string>
  /** The leader was asked for the first snapshot */
  seedAsked: boolean
  /** Bytes each account's snapshot, steps and note state hold in this room, for the memory budgets */
  held: Map<string, number>
  /** Who sent the note state the room keeps, and its size, so a newer one gives that back */
  metaBy: { userId: string; bytes: number } | null
  /** Which connection each step label belongs to, so nobody can send steps as someone else */
  clients: Map<string, string>
}

type ClientMsg =
  | { t: 'join'; room: string; vault: string; kind?: 'channel'; path?: string; shape?: string }
  | { t: 'cast'; room: string; vault: string; data: string }
  | { t: 'leave'; room: string; vault: string }
  | { t: 'steps'; room: string; vault: string; version: number; steps: string[]; client: string }
  | { t: 'snapshot'; room: string; vault: string; version: number; data: string }
  | { t: 'meta'; room: string; vault: string; data: string }
  | { t: 'presence'; room: string; vault: string; data: string }
  | { t: 'saved'; room: string; vault: string; data: string }

export type ServerMsg =
  | { t: 'seed'; room: string }
  | { t: 'joined'; room: string; version: number; snapshot: string; snapshotVersion: number; steps: Step[]; meta: string | null }
  | { t: 'steps'; room: string; version: number; steps: Step[] }
  | { t: 'behind'; room: string; version: number }
  | { t: 'resync'; room: string }
  | { t: 'meta'; room: string; data: string; from: string }
  | { t: 'presence'; room: string; from: string; name: string; data: string | null }
  | { t: 'peers'; room: string; peers: { id: string; name: string }[]; leader: string | null; you: string }
  | { t: 'error'; message: string; room?: string; code?: 'busy' }
  | { t: 'pong' }
  | { t: 'saved'; room: string; data: string; from: string }
  | { t: 'cast'; room: string; data: string; from: string; name: string }

const ROOM_ID = /^[A-Za-z0-9_-]{8,128}$/
const SHAPE = /^[a-z]{1,16}$/
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** A plain vault's room id for a note, as clients make it (liveCipher in @hatch/sync) */
export const plainRoomId = (vault: string, path: string) => createHash('sha256').update(`hatch-live:${vault}:${path}`).digest('hex').slice(0, 64)

/** Who may be in a room: `path` is the note's (plain vaults, when the client says), `channel` a plugin channel */
export type CanUse = (userId: UserId, vault: VaultId, room: { path: string | null; channel: boolean }) => boolean

/** The room's own share in `Room.held`: bytes from people who left, counted in the total but against nobody */
const ROOM_HOLDS = ''

export function createLive(opts: { canUse: CanUse; budget?: Partial<LiveBudget> }) {
  const budget: LiveBudget = { ...LIVE_LIMITS, ...opts.budget }
  const rooms = new Map<string, Room>()
  const conns = new Map<string, LiveConn>()
  const byUser = new Map<string, Set<string>>()
  // Memory the rooms hold, in all and by account. A room's share goes back when it drops its log or closes
  const heldBy = new Map<string, number>()
  let heldTotal = 0
  // Of heldTotal, what comes from accounts' reserves: each account's first bytesReserved
  let reservedTotal = 0
  const reserved = (n: number) => Math.min(n, budget.bytesReserved)
  const hold = (room: Room, userId: string, bytes: number): boolean => {
    const mine = heldBy.get(userId) ?? 0
    if (mine + bytes > budget.bytesPerUser) return false
    const reserves = reservedTotal - reserved(mine) + reserved(mine + bytes)
    if (reserves > budget.bytesReserves || heldTotal + bytes - reserves > budget.bytesTotal) return false
    heldBy.set(userId, mine + bytes)
    heldTotal += bytes
    reservedTotal = reserves
    room.held.set(userId, (room.held.get(userId) ?? 0) + bytes)
    return true
  }
  const giveBack = (room: Room, userId: string, bytes: number) => {
    const had = userId === ROOM_HOLDS ? 0 : (heldBy.get(userId) ?? 0)
    const left = userId === ROOM_HOLDS ? 0 : had - bytes
    reservedTotal += reserved(Math.max(0, left)) - reserved(had)
    if (left > 0) heldBy.set(userId, left)
    else heldBy.delete(userId)
    heldTotal -= bytes
    const inRoom = (room.held.get(userId) ?? 0) - bytes
    if (inRoom > 0) room.held.set(userId, inRoom)
    else room.held.delete(userId)
  }
  /**
   * Someone left a room others keep open: what they sent stays in the room but stops counting
   * against them, so nobody can fill another person's budget by holding rooms open after them
   */
  const release = (room: Room, userId: string) => {
    const bytes = room.held.get(userId)
    if (!bytes) return
    giveBack(room, userId, bytes)
    heldTotal += bytes
    room.held.set(ROOM_HOLDS, (room.held.get(ROOM_HOLDS) ?? 0) + bytes)
    if (room.metaBy?.userId === userId) room.metaBy.userId = ROOM_HOLDS
  }
  /** The room's document goes (a fresh snapshot comes, or it starts over): give back what it held */
  const dropDocument = (room: Room) => {
    for (const [userId, bytes] of [...room.held]) giveBack(room, userId, bytes)
    room.metaBy = null
  }
  /** A room down to one person: they have the note, so the room keeps nothing. A second joiner asks them for a fresh start. */
  const startOver = (room: Room) => {
    dropDocument(room)
    room.snapshot = null
    room.snapshotVersion = room.version = 0
    room.steps = []
    room.stepBytes = 0
    room.meta = null
    room.seedAsked = false
    room.waiting.clear()
    room.clients.clear()
  }

  const peersMsg = (room: Room, you: string): ServerMsg => ({
    t: 'peers',
    room: room.key.slice(room.key.indexOf(':') + 1),
    peers: [...room.peers.values()].map((p) => ({ id: p.id, name: p.name })),
    leader: room.leader,
    you,
  })
  const tellPeers = (room: Room) => {
    for (const p of room.peers.values()) p.send(peersMsg(room, p.id))
  }
  const roomName = (room: Room) => room.key.slice(room.key.indexOf(':') + 1)

  function leave(conn: LiveConn, key: string) {
    const room = rooms.get(key)
    conn.rooms.delete(key)
    conn.paths.delete(key)
    if (!room) return
    room.peers.delete(conn.id)
    room.waiting.delete(conn.id)
    for (const [label, id] of room.clients) if (id === conn.id) room.clients.delete(label)
    if (room.peers.size && ![...room.peers.values()].some((p) => p.userId === conn.userId)) release(room, conn.userId)
    if (!room.peers.size) {
      dropDocument(room)
      rooms.delete(key)
      return
    }
    if (room.peers.size === 1 && !room.channel) {
      room.leader = room.peers.keys().next().value ?? null
      startOver(room)
      for (const p of room.peers.values()) p.send({ t: 'presence', room: roomName(room), from: conn.id, name: conn.name, data: null })
      tellPeers(room)
      return
    }
    if (room.leader === conn.id) {
      room.leader = room.peers.keys().next().value ?? null
      // The one asked for the first snapshot left before sending it: ask the next one
      if (room.snapshot === null) {
        room.seedAsked = false
        if (room.leader) room.waiting.delete(room.leader)
        askSeed(room)
      }
    }
    for (const p of room.peers.values()) p.send({ t: 'presence', room: roomName(room), from: conn.id, name: conn.name, data: null })
    tellPeers(room)
  }

  /** Over a memory budget: everyone in the room goes back to editing on their own, and saving keeps the note */
  function refuseMemory(room: Room, name: string): true {
    for (const p of room.peers.values()) {
      p.send({ t: 'error', message: 'The server is busy. Live editing is paused for this note.', room: name, code: 'busy' })
      p.rooms.delete(room.key)
      p.paths.delete(room.key)
      for (const [label, id] of room.clients) if (id === p.id) room.clients.delete(label)
    }
    dropDocument(room)
    rooms.delete(room.key)
    return true
  }

  /** Two people or more and no document yet: the leader sends theirs. Alone, nobody needs one. */
  function askSeed(room: Room) {
    if (room.channel || room.snapshot !== null || room.seedAsked || !room.leader || room.peers.size < 2) return
    room.seedAsked = true
    room.peers.get(room.leader)?.send({ t: 'seed', room: roomName(room) })
  }

  return {
    rooms,
    connect(userId: UserId, name: string, send: (m: ServerMsg) => void, sessionId: string | null = null): LiveConn | null {
      const mine = byUser.get(userId) ?? new Set()
      if (mine.size >= LIVE_LIMITS.connsPerUser) return null
      const conn: LiveConn = {
        id: randomBytes(9).toString('base64url'),
        userId,
        sessionId,
        name: name.slice(0, 80),
        send,
        rooms: new Set(),
        paths: new Map(),
        budget: { count: 0, since: clock.now() },
        seen: clock.now(),
      }
      conns.set(conn.id, conn)
      mine.add(conn.id)
      byUser.set(userId, mine)
      return conn
    },

    /**
     * Check everyone in every room (or one vault's rooms) can still use the
     * vault, and send out anyone who can't: they were removed, the vault was
     * deleted, or its owner's plan changed. Access is otherwise only checked
     * on joining.
     */
    recheck(vault?: string) {
      for (const [key, room] of [...rooms]) {
        const v = key.slice(0, key.indexOf(':'))
        if (vault !== undefined && v !== vault) continue
        for (const p of [...room.peers.values()]) {
          if (opts.canUse(p.userId, v as VaultId, { path: p.paths.get(key) ?? null, channel: room.channel })) continue
          leave(p, key)
          p.send({ t: 'error', message: 'No such vault', room: roomName(room) })
        }
      }
    },

    /** Bytes the rooms hold, in all and for one account */
    held(userId?: string): number {
      return userId === undefined ? heldTotal : (heldBy.get(userId) ?? 0)
    },

    /** Every open connection */
    connections(): LiveConn[] {
      return [...conns.values()]
    },

    /** Connections that went quiet (no ping for a while): their devices are gone */
    idle(maxMs = 75_000): LiveConn[] {
      const cut = clock.now() - maxMs
      return [...conns.values()].filter((c) => c.seen < cut)
    },

    disconnect(conn: LiveConn) {
      for (const key of [...conn.rooms]) leave(conn, key)
      conns.delete(conn.id)
      const mine = byUser.get(conn.userId)
      mine?.delete(conn.id)
      if (mine && !mine.size) byUser.delete(conn.userId)
    },

    /** Handle one message. Returns false if the connection should be closed. */
    handle(conn: LiveConn, raw: string): boolean {
      if (raw.length > LIVE_LIMITS.message) {
        conn.send({ t: 'error', message: 'Message too large' })
        return false
      }
      const now = clock.now()
      if (now - conn.budget.since > 10_000) conn.budget = { count: 0, since: now }
      if (++conn.budget.count > LIVE_LIMITS.rate) {
        conn.send({ t: 'error', message: 'Too many messages' })
        return false
      }
      conn.seen = now
      let msg: ClientMsg
      try {
        msg = JSON.parse(raw) as ClientMsg
      } catch {
        return false
      }
      // Keep-alive: clients ping, so a vanished device is noticed and dropped
      if (msg && (msg as { t?: unknown }).t === 'ping') {
        conn.send({ t: 'pong' })
        return true
      }
      if (!msg || typeof msg !== 'object' || !isStr(msg.room, 128) || !ROOM_ID.test(msg.room) || !isStr(msg.vault, 64)) {
        conn.send({ t: 'error', message: 'Bad message' })
        return true
      }
      const key = `${msg.vault}:${msg.room}`
      const room = rooms.get(key)

      if (msg.t === 'join') {
        if (conn.rooms.has(key)) return true
        const channel = msg.kind === 'channel'
        // A note's path, in a plain vault: it must be the note the room is for, so folder rules can be checked
        // An editor that holds notes differently (the wiki's) has its own room for the note: same path, same rules
        const shape = msg.shape === undefined ? '' : typeof msg.shape === 'string' && SHAPE.test(msg.shape) ? `#${msg.shape}` : null
        const path = msg.path === undefined || channel ? null : isStr(msg.path, 1024) && shape !== null && plainRoomId(msg.vault, msg.path + shape) === msg.room ? msg.path : false
        if (path === false) {
          conn.send({ t: 'error', message: 'No such room', room: msg.room })
          return true
        }
        // Access is checked when joining, and the room key includes the vault, so other vaults' rooms can't be reached
        if (!opts.canUse(conn.userId, msg.vault as VaultId, { path, channel })) {
          conn.send({ t: 'error', message: 'No such vault', room: msg.room })
          return true
        }
        if (conn.rooms.size >= LIVE_LIMITS.roomsPerConn) {
          conn.send({ t: 'error', message: 'Too many open notes', room: msg.room })
          return true
        }
        let r = room
        if (!r) {
          r = {
            key,
            version: 0,
            snapshot: null,
            snapshotVersion: 0,
            steps: [],
            stepBytes: 0,
            meta: null,
            peers: new Map(),
            leader: null,
            channel,
            waiting: new Set(),
            seedAsked: false,
            held: new Map(),
            metaBy: null,
            clients: new Map(),
          }
          rooms.set(key, r)
        }
        // A note's room and a channel never share an id
        if (r.channel !== channel) {
          conn.send({ t: 'error', message: 'No such room', room: msg.room })
          return true
        }
        if (r.peers.size >= LIVE_LIMITS.peersPerRoom) {
          conn.send({ t: 'error', message: 'This note has too many people in it', room: msg.room })
          return true
        }
        r.peers.set(conn.id, conn)
        conn.rooms.add(key)
        if (path) conn.paths.set(key, path)
        if (!r.leader) r.leader = conn.id
        if (r.channel) {
          tellPeers(r)
          return true
        }
        if (r.snapshot !== null) {
          conn.send({ t: 'joined', room: msg.room, version: r.version, snapshot: r.snapshot, snapshotVersion: r.snapshotVersion, steps: r.steps, meta: r.meta })
        } else if (r.leader !== conn.id) r.waiting.add(conn.id)
        tellPeers(r)
        // The leader's copy of the note is where everyone starts
        askSeed(r)
        return true
      }

      if (!room || !room.peers.has(conn.id)) {
        conn.send({ t: 'resync', room: msg.room })
        return true
      }

      if (msg.t === 'leave') {
        leave(conn, key)
        return true
      }
      // Channels only relay. A note's room never relays plugin messages
      if (room.channel !== (msg.t === 'cast')) return true
      switch (msg.t) {
        case 'cast':
          if (!isStr(msg.data, LIVE_LIMITS.cast)) return true
          for (const p of room.peers.values()) if (p.id !== conn.id) p.send({ t: 'cast', room: msg.room, data: msg.data, from: conn.id, name: conn.name })
          return true
        case 'snapshot': {
          if (!isStr(msg.data, LIVE_LIMITS.message) || !Number.isInteger(msg.version)) return true
          if (room.snapshot === null) {
            // The seed: everyone starts here
            if (conn.id !== room.leader || !room.seedAsked) return true
            if (!hold(room, conn.userId, msg.data.length)) return refuseMemory(room, msg.room)
            room.snapshot = msg.data
            room.snapshotVersion = room.version = 0
            room.steps = []
            room.stepBytes = 0
            for (const id of room.waiting) room.peers.get(id)?.send({ t: 'joined', room: msg.room, version: 0, snapshot: msg.data, snapshotVersion: 0, steps: [], meta: room.meta })
            room.waiting.clear()
            return true
          }
          // A newer snapshot lets the step log shrink. Only one at the current version counts.
          if (msg.version === room.version && msg.version > room.snapshotVersion) {
            const meta = room.metaBy
            dropDocument(room)
            if (meta) hold(room, meta.userId, meta.bytes)
            room.metaBy = meta
            if (!hold(room, conn.userId, msg.data.length)) return refuseMemory(room, msg.room)
            room.snapshot = msg.data
            room.snapshotVersion = msg.version
            room.steps = []
            room.stepBytes = 0
          }
          return true
        }
        case 'steps': {
          if (room.snapshot === null || !Array.isArray(msg.steps) || !msg.steps.length || msg.steps.length > 500 || !Number.isInteger(msg.version) || !isStr(msg.client, 64)) return true
          if (!msg.steps.every((s) => isStr(s, LIVE_LIMITS.step))) return true
          // A step label is one connection's: someone else's would pass as their confirmation
          const owner = room.clients.get(msg.client)
          if (owner !== undefined && owner !== conn.id) return true
          if (msg.version !== room.version) {
            conn.send({ t: 'behind', room: msg.room, version: room.version })
            return true
          }
          // A connection keeps a few labels at most: a fresh one each time would fill the map
          if (owner === undefined && [...room.clients.values()].filter((id) => id === conn.id).length >= LIVE_LIMITS.labelsPerConn) return true
          if (
            !hold(
              room,
              conn.userId,
              msg.steps.reduce((n, d) => n + d.length + LIVE_LIMITS.stepCost, 0),
            )
          )
            return refuseMemory(room, msg.room)
          room.clients.set(msg.client, conn.id)
          const steps = msg.steps.map((data) => ({ data, client: msg.client }))
          const from = room.version
          room.version += steps.length
          room.steps.push(...steps)
          room.stepBytes += steps.reduce((n, s) => n + s.data.length, 0)
          // Too long without a snapshot: everyone starts over from a snapshot
          if (room.steps.length > LIVE_LIMITS.log || room.stepBytes > LIVE_LIMITS.logBytes) {
            dropDocument(room)
            room.snapshot = null
            for (const p of room.peers.values()) {
              p.send({ t: 'steps', room: msg.room, version: from, steps })
              p.send({ t: 'resync', room: msg.room })
            }
            rooms.delete(key)
            for (const p of room.peers.values()) p.rooms.delete(key)
            return true
          }
          for (const p of room.peers.values()) p.send({ t: 'steps', room: msg.room, version: from, steps })
          return true
        }
        case 'meta':
          if (!isStr(msg.data, 256 * 1024)) return true
          if (room.metaBy) giveBack(room, room.metaBy.userId, room.metaBy.bytes)
          room.metaBy = null
          if (!hold(room, conn.userId, msg.data.length)) return refuseMemory(room, msg.room)
          room.metaBy = { userId: conn.userId, bytes: msg.data.length }
          room.meta = msg.data
          // Everyone gets it, the sender too, in the order the server saw them, so two changes at once settle the same way everywhere
          for (const p of room.peers.values()) p.send({ t: 'meta', room: msg.room, data: msg.data, from: conn.id })
          return true
        case 'saved':
          // The saving device says what it uploaded, so the others know when the server has their edits
          if (!isStr(msg.data, 4096) || conn.id !== room.leader) return true
          for (const p of room.peers.values()) if (p.id !== conn.id) p.send({ t: 'saved', room: msg.room, data: msg.data, from: conn.id })
          return true
        case 'presence':
          if (!isStr(msg.data, 4096)) return true
          for (const p of room.peers.values()) if (p.id !== conn.id) p.send({ t: 'presence', room: msg.room, from: conn.id, name: conn.name, data: msg.data })
          return true
      }
      return true
    },
  }
}

/** One-time tickets: a browser can't put a token on a WebSocket, so it trades one for a ticket first */
export function createTickets(ttl = 60_000) {
  const tickets = new Map<string, { userId: UserId; name: string; sessionId: string | null; until: number }>()
  return {
    issue(userId: UserId, name: string, sessionId: string | null = null): string {
      const now = clock.now()
      if (tickets.size > 1000) for (const [k, v] of tickets) if (v.until < now) tickets.delete(k)
      if (tickets.size > 50_000) tickets.clear()
      const t = randomBytes(24).toString('base64url')
      tickets.set(t, { userId, name, sessionId, until: now + ttl })
      return t
    },
    redeem(t: string): { userId: UserId; name: string; sessionId: string | null } | null {
      const v = tickets.get(t)
      tickets.delete(t)
      return v && v.until > clock.now() ? { userId: v.userId, name: v.name, sessionId: v.sessionId } : null
    },
  }
}

// ---------------------------------------------------------------------------

/**
 * Who may be in a live room. A shared vault's rooms follow its owner's plan.
 * Live editing changes the vault: a note named by its path follows the folder
 * rules for that note. Anything else takes a vault-wide role that can write
 * (viewers, guests and workspace refusals are out), and a note's room must
 * name its note when any folder rule applies to the person.
 */
export function liveAccess(sync: SyncStore, plans: { has(userId: string, feature: 'live'): boolean }): CanUse {
  return (userId, vault, { path, channel }) => {
    try {
      if (!plans.has(sync.ownerOf(vault) ?? userId, 'live')) return false
      if (path !== null) {
        const role = sync.reach(userId, vault, true, true)
        return !!role && sync.can(userId, vault, role, path, 'write')
      }
      const role = sync.reach(userId, vault, true)
      return !!role && (channel || !sync.rules.affects(vault, userId, role))
    } catch {
      return false
    }
  }
}

/**
 * Live editing over a WebSocket. A browser can't send a token on one, so it
 * trades its token for a one-time ticket first.
 */
export function liveModule(sync: SyncStore): ServerModule {
  return { feature: 'live', routes: (app, ctx) => mountLive(app, ctx, sync) }
}

function mountLive(app: Hono<AppEnv>, { auth, origins, plans, schedule }: ModuleContext, sync: SyncStore) {
  // A shared vault's rooms follow its owner's plan: people it's shared with edit live when the owner has live editing
  const live = createLive({ canUse: liveAccess(sync, plans) })
  sync.sharing.onRevoke((vault) => live.recheck(vault))
  const tickets = createTickets()
  const ticketLimit = rateLimit('live-ticket', FEATURES.live.limits.tickets.value, 60_000)
  // Close sockets whose device went quiet (lid closed, phone asleep) so they stop holding rooms
  const closers = new Map<string, (code: number, reason: string) => void>()
  const close = (conn: LiveConn, code: number, reason: string) => {
    closers.get(conn.id)?.(code, reason)
    live.disconnect(conn)
  }
  // A socket outlives the request that opened it, so it's checked against its sign-in: signing a device out,
  // a password reset, the directory removing someone or the session running out ends their sockets too
  const db = auth.options.database
  let sessionLive: Database.Statement | null = null
  const signedIn = (conn: LiveConn) =>
    conn.sessionId === null || !!(sessionLive ??= db.prepare(`select 1 from session where id = ? and expiresAt > ?`)).get(conn.sessionId, new Date(clock.now()).toISOString())
  schedule.every(
    20_000,
    'live idle check',
    () => {
      for (const conn of live.idle()) close(conn, 4408, 'Gone quiet')
      for (const conn of live.connections()) if (!signedIn(conn)) close(conn, 4401, 'Signed out')
      // Plans change without telling live: anyone who lost access leaves their rooms
      live.recheck()
    },
    { trace: false },
  )
  api(app, contract.liveTicket, async (c, { body: b }) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ message: 'Sign in to edit together' }, 401)
    // Your own plan, or a vault shared with you by someone whose plan has it. Joining a room checks the vault's owner.
    if (!plans.has(session.user.id, 'live') && !sync.sharing.sharedWith(session.user.id).some((v) => plans.has(v.ownerId, 'live'))) return planRequired(c, 'live')
    if (!ticketLimit(session.user.id) || !ticketLimit(`ip:${clientIp(c)}`)) return c.json({ message: 'Too many tries. Wait a minute.' }, 429)
    // Rooms hold the devices of everyone a vault is shared with: the person's name, then the device tells them apart
    const device = b.device
      ? b.device
          .replace(/[^\p{L}\p{N} ._-]/gu, '')
          .trim()
          .slice(0, 40)
      : ''
    const person = session.user.name || session.user.email.split('@')[0]!
    return { ticket: tickets.issue(session.user.id as UserId, device ? `${person} (${device})` : person, session.session.id) }
  })
  app.get(
    '/api/live',
    async (c, next) => {
      const origin = c.req.header('origin')
      if (origin && !(origins.includes(origin) || origin === 'null' || origin.startsWith('capacitor://') || origin.startsWith('hatch://'))) return c.json({ message: 'Not allowed' }, 403)
      const who = tickets.redeem(c.req.query('ticket') ?? '')
      if (!who) return c.json({ message: 'Sign in again' }, 401)
      c.set('userId', who.userId)
      c.set('liveName', who.name)
      c.set('liveSession', who.sessionId)
      await next()
    },
    upgradeWebSocket((c: Context<AppEnv>) => {
      let conn: LiveConn | null = null
      return {
        onOpen(_e, ws) {
          conn = live.connect(
            c.get('userId'),
            c.get('liveName'),
            (m) => {
              try {
                ws.send(JSON.stringify(m))
              } catch {}
            },
            c.get('liveSession'),
          )
          if (!conn) ws.close(4429, 'Too many connections')
          else closers.set(conn.id, (code, reason) => ws.close(code, reason))
        },
        onMessage(e, ws) {
          if (!conn) return
          const data = typeof e.data === 'string' ? e.data : null
          if (data === null || data.length > LIVE_LIMITS.message || !live.handle(conn, data)) ws.close(4400, 'Bad message')
        },
        onClose() {
          if (conn) {
            closers.delete(conn.id)
            live.disconnect(conn)
          }
          conn = null
        },
      }
    }),
  )
}
