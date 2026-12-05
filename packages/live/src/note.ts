import type { Editor, RemoteCursor } from '@hatch/editor'
import type { LiveCipher } from '@hatch/sync'
import type { LiveClient, LiveMessage } from './client.ts'

/**
 * One open note in a live room. Everyone starts from the same document (the
 * first person's, or the room's latest snapshot) and sends ProseMirror steps,
 * which the server puts in order. Frontmatter goes as a separate message,
 * ordered by the server too. Cursors go as presence.
 *
 * Saving: the room's leader saves and uploads the note and says so ("saved",
 * with the step version its upload covers). The others hold the file in sync
 * and, on leaving, take the server's copy only once a save covers everything
 * they typed.
 */

export interface Peer {
  id: string
  name: string
  /** A CSS color token for their cursor and avatar */
  color: string
  you: boolean
}

export interface Saved {
  /** The sync engine's name for the uploaded version */
  hash: string
  /** Steps that upload includes */
  version: number
}

export interface LiveNoteOptions {
  client: LiveClient
  vault: string
  path: string
  cipher: LiveCipher
  editor: Editor
  /**
   * Editors that hold a note differently (the wiki's leaves out the title
   * heading and properties) can't share steps: each shape has its own room,
   * and file sync merges what they save
   */
  shape?: string
  /** Who's here, and whether this device saves for the room */
  onPeers?(peers: Peer[], leader: boolean): void
  onState?(state: 'joining' | 'live' | 'offline'): void
  /** The leader uploaded a version */
  onSaved?(s: Saved): void
  /**
   * The room's version is about to replace edits made here that never reached
   * the room (typed offline, or before joining). Keep them somewhere.
   */
  onDiverged?(local: string): void | Promise<void>
  /** The server sent this device out of the room: the vault was deleted or is no longer shared with it, or the server is out of memory for it */
  onGone?(): void
}

const PEER_COLORS = 8
/** Steps between snapshots, so a late joiner doesn't replay a long log */
const SNAPSHOT_EVERY = 200
/** How long a device that left waits to hear that its last edits were saved */
const LINGER_MS = 10_000

export const peerColor = (id: string) => {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `var(--h-peer-${(h % PEER_COLORS) + 1})`
}

const newClientId = () => Math.random().toString(36).slice(2, 12)

export class LiveNote {
  private room = ''
  private leave: (() => void) | null = null
  /** A fresh id for every session start, so steps from an earlier connection are never mistaken for confirmations */
  private clientID = newClientId()
  private ready = false
  private stopped = false
  /** The editor is applying a session change, not the person typing */
  private applying = false
  /** Edits made while not in the room */
  private offlineEdits = false
  /** The step version last sent and not yet answered */
  private inflight: number | null = null
  private snapshotAt = 0
  private lastMeta: string | null = null
  private you = ''
  private leader = false
  private peers: { id: string; name: string }[] = []
  private cursors = new Map<string, Omit<RemoteCursor, 'id'>>()
  private queue: Promise<void> = Promise.resolve()
  private presenceTimer: ReturnType<typeof setTimeout> | null = null
  /** The room version that includes everything typed here */
  private mine = 0
  private lastSaved: Saved | null = null
  /** After leaving: waiting to hear that a save covers this device's edits */
  private lingering: { until: ReturnType<typeof setTimeout>; done(s: Saved | null): void } | null = null

  constructor(private o: LiveNoteOptions) {}

  /** Editing together right now */
  get live() {
    return this.ready
  }
  get isLeader() {
    return this.leader
  }
  /** What the leader last uploaded */
  get saved() {
    return this.lastSaved
  }
  /** Whether a save holds everything typed here */
  covered(s: Saved | null = this.lastSaved): boolean {
    return !!s && s.version >= this.mine && !this.o.editor.sendable()
  }

  async start() {
    this.room = await this.o.cipher.roomId(this.o.shape ? `${this.o.path}#${this.o.shape}` : this.o.path)
    if (this.stopped) return
    this.o.onState?.('joining')
    this.leave = this.o.client.join(
      this.o.vault,
      this.room,
      (m) => {
        // Messages are handled one at a time, in order: opening them is async
        this.queue = this.queue
          .then(() => this.handle(m))
          .catch((e) => {
            console.warn('[hatch] live:', e)
            // Something couldn't be read: start over from the room's copy rather than drift
            if (!this.stopped) void this.handle({ t: 'resync', room: this.room })
          })
      },
      undefined,
      // A plain vault's note says which note it is, so the server can apply folder rules. Encrypted vaults never send it.
      this.o.cipher.plain ? this.o.path : undefined,
      this.o.shape,
    )
  }

  /**
   * Leave the room. With `waitForSave`, stay listening (without the editor)
   * until a save covers this device's edits, or a few seconds pass. Resolves
   * with that save, or null.
   */
  stop(opts: { waitForSave?: boolean } = {}): Promise<Saved | null> {
    const wait = opts.waitForSave && this.ready && !this.leader && !this.o.editor.sendable()
    const hadSaved = this.ready && this.covered() ? this.lastSaved : null
    this.stopped = true
    if (this.presenceTimer) clearTimeout(this.presenceTimer)
    this.o.editor.stopCollab()
    this.ready = false
    if (hadSaved || !wait) {
      this.leave?.()
      this.leave = null
      return Promise.resolve(hadSaved)
    }
    return new Promise((resolve) => {
      const done = (s: Saved | null) => {
        if (!this.lingering) return
        clearTimeout(this.lingering.until)
        this.lingering = null
        this.leave?.()
        this.leave = null
        resolve(s)
      }
      this.lingering = { until: setTimeout(() => done(null), LINGER_MS), done }
    })
  }

  /** The leader uploaded the note: tell the others what that upload holds */
  announceSaved(hash: string, version: number) {
    if (!this.ready || !this.leader) return
    this.lastSaved = { hash, version }
    void this.o.cipher.seal(this.room, JSON.stringify({ hash, version }), 'saved').then((data) => this.send({ t: 'saved', data }))
  }

  /** Call after every edit */
  changed() {
    if (this.applying) return
    if (!this.ready) {
      if (!this.stopped) this.offlineEdits = true
      return
    }
    this.trySend()
    const fm = this.o.editor.getFrontmatter()
    if (fm !== this.lastMeta) {
      this.lastMeta = fm
      void this.o.cipher.seal(this.room, JSON.stringify({ frontmatter: fm }), 'meta').then((data) => this.send({ t: 'meta', data }))
    }
  }

  /** Call when the selection moves */
  selectionChanged() {
    if (!this.ready || this.presenceTimer) return
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null
      if (!this.ready) return
      const { anchor, head } = this.o.editor.view.state.selection
      void this.o.cipher.seal(this.room, JSON.stringify({ anchor, head }), 'presence').then((data) => this.send({ t: 'presence', data }))
    }, 80)
  }

  /** Join the room again as the first join did: with the note's path (plain vaults), so folder rules are checked again */
  private rejoin() {
    const plain = this.o.cipher.plain
    this.send({ t: 'join', ...(plain ? { path: this.o.path } : {}), ...(plain && this.o.shape ? { shape: this.o.shape } : {}) })
  }

  private send(m: Record<string, unknown>) {
    this.o.client.send({ ...m, room: this.room, vault: this.o.vault } as never)
  }

  /** Run an editor change that comes from the session, not from typing */
  private apply(fn: () => void) {
    this.applying = true
    try {
      fn()
    } finally {
      this.applying = false
    }
  }

  private trySend() {
    const s = this.o.editor.sendable()
    if (!s || this.inflight === s.version) return
    this.inflight = s.version
    const version = s.version
    const client = this.clientID
    void Promise.all(s.steps.map((step) => this.o.cipher.seal(this.room, JSON.stringify(step), 'step'))).then((steps) => {
      if (this.inflight === version && this.ready && this.clientID === client) this.send({ t: 'steps', version, steps, client })
    })
  }

  private async sendSnapshot() {
    const snap = this.o.editor.collabSnapshot()
    if (!snap) return
    this.snapshotAt = snap.version
    const data = await this.o.cipher.seal(this.room, JSON.stringify({ doc: snap.doc, meta: snap.meta }), 'snapshot')
    this.send({ t: 'snapshot', version: snap.version, data })
  }

  private paintCursors() {
    if (!this.ready) return
    this.apply(() => this.o.editor.setRemoteCursors([...this.cursors].map(([id, c]) => ({ id, ...c }))))
  }

  private emitPeers() {
    const list = this.peers.map((p) => ({ id: p.id, name: p.name, color: peerColor(p.id), you: p.id === this.you }))
    this.o.onPeers?.(list, this.leader)
  }

  private async openJson<T>(data: string, kind: string): Promise<T> {
    return JSON.parse(await this.o.cipher.open(this.room, data, kind)) as T
  }

  private async handle(m: LiveMessage) {
    // After leaving, only news of a save matters (see stop)
    if (this.stopped) {
      if (m.t === 'saved' && this.lingering) {
        const s = await this.openJson<Saved>(m.data, 'saved')
        if (typeof s.hash === 'string' && typeof s.version === 'number' && s.version >= this.mine) this.lingering?.done(s)
      }
      return
    }
    const ed = this.o.editor
    switch (m.t) {
      case 'seed': {
        // This copy is where everyone starts
        this.clientID = newClientId()
        this.apply(() => ed.startCollab({ version: 0, clientID: this.clientID }))
        this.inflight = null
        this.mine = 0
        this.lastMeta = ed.getFrontmatter()
        // The snapshot goes first: steps sent before it would be dropped
        await this.sendSnapshot()
        if (this.stopped) return
        this.ready = true
        this.offlineEdits = false
        this.o.onState?.('live')
        this.trySend()
        return
      }
      case 'joined': {
        const snap = await this.openJson<{ doc: unknown; meta: Parameters<Editor['startCollab']>[0]['meta'] }>(m.snapshot, 'snapshot')
        const steps = await Promise.all(m.steps.map(async (s) => ({ step: await this.openJson<unknown>(s.data, 'step'), client: s.client })))
        const fm = m.meta ? (await this.openJson<{ frontmatter: string | null }>(m.meta, 'meta')).frontmatter : undefined
        // Switched notes while this was being read: never put this room's text into another note
        if (this.stopped) return
        const before = ed.getMarkdown()
        this.clientID = newClientId()
        this.apply(() => {
          ed.startCollab({ version: m.snapshotVersion, clientID: this.clientID, doc: snap.doc, meta: snap.meta })
          ed.receive(steps)
          if (fm !== undefined && fm !== ed.getFrontmatter()) ed.setFrontmatter(fm)
        })
        // Edits made here that the room never saw would be lost: hand them over first
        if (this.offlineEdits && ed.getMarkdown() !== before) await this.o.onDiverged?.(before)
        this.offlineEdits = false
        this.ready = true
        this.inflight = null
        this.mine = 0
        this.snapshotAt = m.snapshotVersion
        this.lastMeta = ed.getFrontmatter()
        this.o.onState?.('live')
        this.paintCursors()
        this.trySend()
        return
      }
      case 'steps': {
        if (!this.ready) return
        const at = ed.collabVersion() ?? 0
        if (m.version > at) {
          // Missed some: start over from the room's snapshot
          this.offlineEdits = ed.sendable() !== null
          this.ready = false
          this.send({ t: 'leave' })
          this.rejoin()
          return
        }
        const fresh = m.steps.slice(at - m.version)
        if (fresh.length) {
          const steps = await Promise.all(fresh.map(async (s) => ({ step: await this.openJson<unknown>(s.data, 'step'), client: s.client })))
          if (this.stopped || !this.ready || (ed.collabVersion() ?? 0) !== at) return
          this.apply(() => ed.receive(steps))
          // Our own steps came back: the room has everything typed here up to this version
          if (fresh.some((s) => s.client === this.clientID)) this.mine = ed.collabVersion() ?? this.mine
        }
        this.inflight = null
        const now = ed.collabVersion() ?? 0
        if (this.leader && now - this.snapshotAt >= SNAPSHOT_EVERY && !ed.sendable()) await this.sendSnapshot()
        this.trySend()
        return
      }
      case 'behind':
        // Others got in first. Their steps have arrived by now: rebase and try again.
        this.inflight = null
        this.trySend()
        return
      case 'resync':
      case 'disconnected':
        if (this.ready) {
          // Keep editing locally. What happens next is merged or kept when the room is back.
          this.ready = false
          this.offlineEdits = ed.sendable() !== null
          this.apply(() => ed.stopCollab())
          this.cursors.clear()
        }
        // Peers stay listed while reconnecting
        this.o.onState?.(m.t === 'disconnected' ? 'offline' : 'joining')
        if (m.t === 'resync') this.rejoin()
        return
      case 'meta': {
        if (!this.ready) return
        const fm = (await this.openJson<{ frontmatter: string | null }>(m.data, 'meta')).frontmatter
        if (this.stopped || !this.ready) return
        // The server's order decides, the sender's own change included
        this.lastMeta = fm
        if (fm !== ed.getFrontmatter()) this.apply(() => ed.setFrontmatter(fm))
        return
      }
      case 'saved': {
        const s = await this.openJson<Saved>(m.data, 'saved')
        if (typeof s.hash !== 'string' || typeof s.version !== 'number') return
        this.lastSaved = s
        this.o.onSaved?.(s)
        return
      }
      case 'presence': {
        if (m.data === null) this.cursors.delete(m.from)
        else {
          const p = await this.openJson<{ anchor: number; head: number }>(m.data, 'presence')
          if (typeof p.anchor !== 'number' || typeof p.head !== 'number') return
          this.cursors.set(m.from, { name: m.name, color: peerColor(m.from), anchor: p.anchor, head: p.head })
        }
        if (!this.stopped) this.paintCursors()
        return
      }
      case 'peers': {
        this.you = m.you
        this.leader = m.leader === m.you
        this.peers = m.peers
        for (const id of [...this.cursors.keys()]) if (!m.peers.some((p) => p.id === id)) this.cursors.delete(id)
        this.paintCursors()
        this.emitPeers()
        return
      }
      case 'error':
        console.warn('[hatch] live:', m.message)
        // No access any more, or the server has no room for this note: stop editing together and
        // leave the room, so a reconnect doesn't knock again and keystrokes don't keep rejoining
        if ((m.message === 'No such vault' || m.code === 'busy') && !this.stopped) {
          this.peers = []
          this.cursors.clear()
          this.emitPeers()
          this.o.onGone?.()
        }
        return
      case 'pong':
      // Plugin channels only: never sent to a note's room
      case 'cast':
        return
    }
  }
}
