/**
 * How the hooks reach other people as things happen: someone typing, a card
 * moved, a message posted. Only small hints travel this way. The notes are
 * still the truth: a hint makes the others read the disk again sooner.
 *
 * The shape matches `ChannelTransport` in @hatch/plugin-api, so the transports
 * the app already builds (a server room, other windows) plug straight in.
 */

/** Someone at the other end */
export interface LivePeer {
  id: string
  name: string
  self: boolean
}

/** A two-way pipe for small JSON text */
export interface LiveTransport {
  send(data: string): void
  onMessage(fn: (data: string, from: LivePeer) => void): () => void
  close(): void
}

/** What the hooks send each other. Anything else that arrives is dropped */
export type Hint =
  /** Files changed: read the disk again */
  | { t: 'changed'; by: string }
  /** Typing in a channel (or a thread of it). Sent at most every couple of seconds while keys go down */
  | { t: 'typing'; by: string; thread?: string }
  /** Stopped typing: posted, or cleared the box */
  | { t: 'idle'; by: string }
  /** A card moved, shown on the others' boards before their disk catches up */
  | { t: 'move'; by: string; path: string; status: string }

const MAX = 2048

/** Hint text, or null when it doesn't fit */
function encodeHint(h: Hint): string | null {
  const text = JSON.stringify(h)
  return text.length <= MAX ? text : null
}

/** A hint back from text, or null when it isn't one: other ends aren't trusted to send the right shape */
function decodeHint(text: string): Hint | null {
  if (typeof text !== 'string' || text.length > MAX) return null
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return null
  }
  if (!v || typeof v !== 'object') return null
  const h = v as Record<string, unknown>
  const s = (k: string) => typeof h[k] === 'string' && h[k].length > 0 && h[k].length <= 512
  if (!s('by')) return null
  if (h.t === 'changed' || h.t === 'idle') return { t: h.t, by: h.by as string }
  if (h.t === 'typing') return { t: 'typing', by: h.by as string, ...(s('thread') ? { thread: h.thread as string } : {}) }
  if (h.t === 'move' && s('path') && s('status')) return { t: 'move', by: h.by as string, path: h.path as string, status: h.status as string }
  return null
}

/**
 * The default: this device's other tabs and windows (BroadcastChannel). With
 * no BroadcastChannel it reaches nobody, which is still a working transport.
 *
 * @param key Which conversation: a vault and a board or channel
 */
export function tabsTransport(key: string): LiveTransport {
  const BC = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel
  const bc = BC ? new BC(`hatch-react:${key}`) : null
  const listeners = new Set<(data: string, from: LivePeer) => void>()
  if (bc)
    bc.onmessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return
      for (const fn of listeners) fn(e.data, { id: 'tab', name: 'Another tab', self: false })
    }
  return {
    send: (data) => bc?.postMessage(data),
    onMessage(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    close() {
      listeners.clear()
      bc?.close()
    },
  }
}

/**
 * Transports shared by key: two hooks on the same board use one connection,
 * closed when the last lets go.
 */
export class LiveHub {
  private open = new Map<string, { transport: LiveTransport; users: number; listeners: Set<(h: Hint) => void> }>()
  constructor(private readonly connect: (key: string) => LiveTransport) {}

  /**
   * Listen on a key and get a way to send on it
   *
   * @returns send, and a function that lets go
   */
  join(key: string, listen: (h: Hint) => void): { send(h: Hint): void; leave(): void } {
    let entry = this.open.get(key)
    if (!entry) {
      const listeners = new Set<(h: Hint) => void>()
      const transport = this.connect(key)
      transport.onMessage((data, from) => {
        if (from.self) return
        const h = decodeHint(data)
        if (h) for (const fn of listeners) fn(h)
      })
      entry = { transport, users: 0, listeners }
      this.open.set(key, entry)
    }
    const e = entry
    e.users++
    e.listeners.add(listen)
    let left = false
    return {
      send: (h) => {
        const text = encodeHint(h)
        if (text && !left) e.transport.send(text)
      },
      leave: () => {
        if (left) return
        left = true
        e.listeners.delete(listen)
        if (--e.users === 0) {
          e.transport.close()
          this.open.delete(key)
        }
      },
    }
  }
}
