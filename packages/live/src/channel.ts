import type { LiveCipher } from '@hatch/sync'
import type { LiveClient, LiveMessage } from './client.ts'

/**
 * A plugin's live channel over the server: join a channel room, send and
 * receive small sealed messages, and know who else is in it. The server only
 * relays (see `cast` in apps/server/src/live.ts). The shape matches
 * `ChannelTransport` in @hatch/plugin-api, which the app hands to the plugin host.
 */

/** Someone in the channel */
export interface ChannelPeer {
  id: string
  name: string
  self: boolean
}

export interface ServerChannelOptions {
  client: LiveClient
  vault: string
  cipher: LiveCipher
  /** "<plugin>/<name>". Hashed with the vault's key into the room id, so the server never sees it */
  key: string
}

/**
 * Join a plugin channel on the server
 *
 * @param o The connection, the vault and the channel's key
 * @returns A transport: send, listen, peers, close
 */
export function serverChannel(o: ServerChannelOptions) {
  const messages = new Set<(data: string, from: ChannelPeer) => void>()
  const peerFns = new Set<(peers: ChannelPeer[]) => void>()
  let peers: ChannelPeer[] = [{ id: 'self', name: 'You', self: true }]
  let room: string | null = null
  let leave: (() => void) | null = null
  let closed = false
  /** In the room: the server said who's here. Sends wait until then (the socket may still be connecting) */
  let joined = false
  /** Sent before joining: go out once in */
  const early: string[] = []

  const out = (data: string) => {
    if (!room) return
    const r = room
    void o.cipher.seal(r, data, 'cast').then((sealed) => o.client.send({ t: 'cast', room: r, vault: o.vault, data: sealed }))
  }
  const on = (m: LiveMessage) => {
    if (m.t === 'peers') {
      joined = true
      for (const d of early.splice(0)) out(d)
      peers = m.peers.map((p) => ({ id: p.id, name: p.name, self: p.id === m.you }))
      for (const fn of peerFns) fn(peers)
    } else if (m.t === 'cast' && room) {
      const from = { id: m.from, name: m.name, self: false }
      void o.cipher.open(room, m.data, 'cast').then(
        (text) => {
          if (!closed) for (const fn of messages) fn(text, from)
        },
        // Sealed with another key, or changed on the way: not for us
        () => {},
      )
    } else if (m.t === 'disconnected' || (m.t === 'error' && m.room)) {
      joined = false
      peers = [{ id: 'self', name: 'You', self: true }]
      for (const fn of peerFns) fn(peers)
    }
  }
  void o.cipher.roomId(`plugin-channel:${o.key}`).then((r) => {
    if (closed) return
    room = r
    leave = o.client.join(o.vault, r, on, 'channel')
  })

  return {
    send(data: string) {
      if (closed) return
      if (joined) out(data)
      else if (early.length < 20) early.push(data)
    },
    onMessage(fn: (data: string, from: ChannelPeer) => void) {
      messages.add(fn)
      return () => void messages.delete(fn)
    },
    peers: () => peers,
    onPeers(fn: (peers: ChannelPeer[]) => void) {
      peerFns.add(fn)
      return () => void peerFns.delete(fn)
    },
    close() {
      closed = true
      messages.clear()
      peerFns.clear()
      leave?.()
    },
  }
}
