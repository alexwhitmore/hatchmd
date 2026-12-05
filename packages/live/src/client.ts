/**
 * One WebSocket to a Hatch server for every live note on this device. It
 * reconnects with backoff and rejoins every room it was in.
 */

export type LiveStatus = 'connecting' | 'open' | 'closed'

/** What the server sends (see apps/server/src/live.ts), plus `disconnected` from this client */
export type LiveMessage =
  | { t: 'seed'; room: string }
  | { t: 'joined'; room: string; version: number; snapshot: string; snapshotVersion: number; steps: { data: string; client: string }[]; meta: string | null }
  | { t: 'steps'; room: string; version: number; steps: { data: string; client: string }[] }
  | { t: 'behind'; room: string; version: number }
  | { t: 'resync'; room: string }
  | { t: 'meta'; room: string; data: string; from: string }
  | { t: 'presence'; room: string; from: string; name: string; data: string | null }
  | { t: 'peers'; room: string; peers: { id: string; name: string }[]; leader: string | null; you: string }
  | { t: 'saved'; room: string; data: string; from: string }
  | { t: 'cast'; room: string; data: string; from: string; name: string }
  /** `busy`: the server is out of room for this note, so editing together stops here and saving carries on */
  | { t: 'error'; message: string; room?: string; code?: 'busy' }
  | { t: 'pong' }
  | { t: 'disconnected'; room: string }

export interface LiveClientOptions {
  /** ws:// or wss:// address of /api/live */
  url: string
  /** A one-time ticket from the server (POST /api/live/ticket) */
  ticket(): Promise<string>
  WebSocket?: typeof WebSocket
  onStatus?(s: LiveStatus): void
}

interface Joined {
  vault: string
  room: string
  /** A plugin's channel rather than a note */
  kind?: 'channel'
  /** The note's path, sent only for plain vaults so folder rules apply */
  path?: string
  /** The kind of editor the room is for (see LiveNote's `shape`) */
  shape?: string
  on(m: LiveMessage): void
}

const joinMessage = (r: Joined) => ({
  t: 'join' as const,
  room: r.room,
  vault: r.vault,
  ...(r.kind ? { kind: r.kind } : {}),
  ...(r.path !== undefined ? { path: r.path } : {}),
  ...(r.shape && r.path !== undefined ? { shape: r.shape } : {}),
})

export class LiveClient {
  private ws: WebSocket | null = null
  private rooms = new Map<string, Joined>()
  private backoff = 1000
  private stopped = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private pinger: ReturnType<typeof setInterval> | null = null
  /** Last message from the server, to notice a connection that died quietly */
  private heard = 0
  status: LiveStatus = 'closed'

  constructor(private o: LiveClientOptions) {}

  start() {
    this.stopped = false
    if (!this.ws) void this.connect()
    if (typeof addEventListener === 'function') addEventListener('online', this.onOnline)
  }

  /** Back online: try now instead of waiting out the backoff */
  private onOnline = () => {
    if (this.stopped || this.ws) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.backoff = 1000
    void this.connect()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (typeof removeEventListener === 'function') removeEventListener('online', this.onOnline)
    this.ws?.close()
    this.ws = null
    this.setStatus('closed')
  }

  /** Join a note's room, or with `kind: 'channel'` a plugin's channel. Returns a function that leaves it. */
  join(vault: string, room: string, on: (m: LiveMessage) => void, kind?: 'channel', path?: string, shape?: string): () => void {
    const entry: Joined = { vault, room, on, ...(kind ? { kind } : {}), ...(path !== undefined ? { path } : {}), ...(shape ? { shape } : {}) }
    // Already in it (a note just closed is still waiting to hear about a save): start fresh
    if (this.rooms.has(room)) this.send({ t: 'leave', room, vault })
    this.rooms.set(room, entry)
    this.send(joinMessage(entry))
    this.start()
    return () => {
      if (this.rooms.get(room) !== entry) return
      this.rooms.delete(room)
      this.send({ t: 'leave', room, vault })
    }
  }

  send(msg: { t: string; room: string; vault: string; [k: string]: unknown }) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg))
  }

  private setStatus(s: LiveStatus) {
    if (this.status === s) return
    this.status = s
    this.o.onStatus?.(s)
  }

  private retry() {
    if (this.stopped || this.timer) return
    const wait = this.backoff * (0.8 + Math.random() * 0.4)
    this.backoff = Math.min(this.backoff * 2, 30_000)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.connect()
    }, wait)
  }

  private async connect() {
    if (this.stopped || this.ws) return
    this.setStatus('connecting')
    let ticket: string
    try {
      ticket = await this.o.ticket()
    } catch {
      this.setStatus('closed')
      return this.retry()
    }
    if (this.stopped || this.ws) return
    const WS = this.o.WebSocket ?? globalThis.WebSocket
    const ws = new WS(`${this.o.url}?ticket=${encodeURIComponent(ticket)}`)
    this.ws = ws
    ws.onopen = () => {
      this.backoff = 1000
      this.heard = Date.now()
      this.setStatus('open')
      // Ping now and then: the server drops quiet devices, and a reply proves the line still works
      if (this.pinger) clearInterval(this.pinger)
      this.pinger = setInterval(() => {
        if (this.ws !== ws) return
        if (Date.now() - this.heard > 60_000) return ws.close()
        if (ws.readyState === 1) ws.send('{"t":"ping"}')
      }, 25_000)
      for (const r of this.rooms.values()) this.send(joinMessage(r))
    }
    ws.onmessage = (e) => {
      this.heard = Date.now()
      let m: LiveMessage
      try {
        m = JSON.parse(typeof e.data === 'string' ? e.data : '') as LiveMessage
      } catch {
        return
      }
      if (m.t === 'pong') return
      if (m.t === 'error' && !m.room) return console.warn('[hatch] live:', m.message)
      const r = m.room ? this.rooms.get(m.room) : undefined
      r?.on(m)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      if (this.pinger) clearInterval(this.pinger)
      this.pinger = null
      this.setStatus('closed')
      for (const r of this.rooms.values()) r.on({ t: 'disconnected', room: r.room })
      this.retry()
    }
    ws.onerror = () => ws.close()
  }
}
