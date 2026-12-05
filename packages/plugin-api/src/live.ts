import type { Json, Peer } from './types.ts'

/**
 * The plumbing under `ctx.live`. The host turns a plugin's channel into a
 * `ChannelTransport` from the app: messages as text, peers as a list. The app
 * builds one from a server room, this device's other windows, or both.
 */

/** Channel names plugins may use */
export const CHANNEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/
/** Biggest message a plugin may send, as UTF-8 bytes of JSON */
export const MAX_MESSAGE = 16 * 1024

/** How a channel reaches others. Data is JSON text the host made and checks again on the way in */
export interface ChannelTransport {
  send(data: string): void
  onMessage(fn: (data: string, from: Peer) => void): () => void
  peers(): Peer[]
  onPeers(fn: (peers: Peer[]) => void): () => void
  close(): void
}

/**
 * A plugin's value as channel text, or null when it isn't plain JSON or is too big
 *
 * @param data What the plugin sent
 * @returns The JSON text, or null to drop it
 */
export function encodeMessage(data: Json): string | null {
  let text: string | undefined
  try {
    text = JSON.stringify(data)
  } catch {
    return null
  }
  // Bytes, not characters: sealed and wrapped, it still has to fit the server's limit
  return text !== undefined && new TextEncoder().encode(text).length <= MAX_MESSAGE ? text : null
}

/**
 * Channel text back to a value, or undefined when it can't be read
 *
 * @param text What arrived
 * @returns The value, or undefined to drop it
 */
export function decodeMessage(text: string): Json | undefined {
  if (typeof text !== 'string' || text.length > MAX_MESSAGE) return undefined
  try {
    return JSON.parse(text) as Json
  } catch {
    return undefined
  }
}

const randomId = () => Math.random().toString(36).slice(2, 12)
const SELF: Peer = { id: 'self', name: 'You', self: true }

/**
 * A channel to this device's other windows and tabs (BroadcastChannel). With no
 * BroadcastChannel it reaches nobody, which is still a working channel.
 *
 * @param key The channel's full key, "<plugin>/<name>", plus whatever the app adds to keep vaults apart
 * @param name What other windows see this one as
 * @returns A transport for the host
 */
export function localTransport(key: string, name = 'This device'): ChannelTransport {
  const BC = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel
  const bc = BC ? new BC(`hatch-live:${key}`) : null
  const me = randomId()
  const listeners = new Set<(data: string, from: Peer) => void>()
  if (bc)
    bc.onmessage = (e: MessageEvent) => {
      const m = e.data as { from?: unknown; data?: unknown } | null
      if (!m || typeof m.from !== 'string' || typeof m.data !== 'string') return
      const from: Peer = { id: `local-${m.from}`, name, self: false }
      for (const fn of listeners) fn(m.data, from)
    }
  return {
    send: (data) => bc?.postMessage({ from: me, data }),
    onMessage: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    peers: () => [SELF],
    onPeers: () => () => {},
    close: () => {
      listeners.clear()
      bc?.close()
    },
  }
}

/**
 * Everyone on this device using one channel key, sharing one way out: this
 * device's other windows always, and the server room when there is one. The
 * server room can come and go (signing in, a vault linked later) without the
 * plugins noticing. Each message carries an id, so one that arrives by both
 * routes is passed on once, to every listener.
 */
export class ChannelHub {
  private handles = new Set<{ msg: Set<(data: string, from: Peer) => void>; peers: Set<(peers: Peer[]) => void> }>()
  private seen: string[] = []
  private server: ChannelTransport | null = null
  private offServer: (() => void)[] = []
  private offLocal: () => void

  /**
   * @param local The transport to this device's other windows
   * @param onEmpty Called when the last handle closes, after the hub has closed everything
   */
  constructor(
    private local: ChannelTransport,
    private onEmpty: () => void,
  ) {
    this.offLocal = local.onMessage((raw, from) => this.arrive(raw, from))
  }

  /**
   * Use this server room from now on, or none. The old one is left
   *
   * @param t The server room, or null when the vault doesn't sync (or not yet)
   */
  setServer(t: ChannelTransport | null) {
    for (const off of this.offServer.splice(0)) off()
    this.server?.close()
    this.server = t
    if (t)
      this.offServer.push(
        t.onMessage((raw, from) => this.arrive(raw, from)),
        t.onPeers(() => this.tellPeers()),
      )
    this.tellPeers()
  }

  /** Who's here: the server room's people when it knows more than this device */
  peers(): Peer[] {
    const p = this.server?.peers()
    return p && p.length > 1 ? p : this.local.peers()
  }

  /**
   * A handle for one channel user. Closing the last handle closes the hub
   *
   * @returns A transport
   */
  open(): ChannelTransport {
    const h = { msg: new Set<(data: string, from: Peer) => void>(), peers: new Set<(peers: Peer[]) => void>() }
    this.handles.add(h)
    let closed = false
    return {
      send: (data) => {
        if (closed) return
        const w = JSON.stringify({ i: randomId(), d: data })
        this.server?.send(w)
        this.local.send(w)
      },
      onMessage: (fn) => {
        h.msg.add(fn)
        return () => h.msg.delete(fn)
      },
      peers: () => this.peers(),
      onPeers: (fn) => {
        h.peers.add(fn)
        return () => h.peers.delete(fn)
      },
      close: () => {
        if (closed) return
        closed = true
        this.handles.delete(h)
        if (this.handles.size) return
        this.setServer(null)
        this.offLocal()
        this.local.close()
        this.onEmpty()
      },
    }
  }

  private tellPeers() {
    const p = this.peers()
    for (const h of this.handles) for (const fn of h.peers) fn(p)
  }

  private arrive(raw: string, from: Peer) {
    let m: { i?: unknown; d?: unknown }
    try {
      m = JSON.parse(raw) as { i?: unknown; d?: unknown }
    } catch {
      return
    }
    if (typeof m.i !== 'string' || typeof m.d !== 'string' || this.seen.includes(m.i)) return
    this.seen.push(m.i)
    if (this.seen.length > 200) this.seen.shift()
    for (const h of this.handles) for (const fn of h.msg) fn(m.d, from)
  }
}
