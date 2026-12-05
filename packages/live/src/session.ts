import type { Editor } from '@hatch/editor'
import type { LiveCipher } from '@hatch/sync'
import type { LiveClient } from './client.ts'
import { LiveNote, type Peer } from './note.ts'

/** What a live note needs from the vault's sync (`SyncClient` from @hatch/sync has all of it) */
export interface LiveSync {
  liveTarget(): { vault: string; cipher: LiveCipher } | null
  setLiveHeld(path: string, held: boolean, follow?: { local: string; server: string }): void
  adoptServer(path: string, server: string): void
  onPushed(fn: (path: string, hash: string) => void): () => void
  hashText(text: string): Promise<string | null>
}

/** Who's on the note with you, for the people shown above it */
export interface LiveView {
  peers: Peer[]
  state: 'joining' | 'live' | 'offline'
  /** This device saves for everyone */
  saving: boolean
}

export interface LiveSessionOptions {
  client: LiveClient
  sync: LiveSync
  path: string
  editor: Editor
  /** Editors that show a note differently (the wiki leaves out its title and properties) meet in their own rooms */
  shape?: string
  /**
   * The note's file as this editor would save it now. Defaults to the
   * editor's Markdown, for an editor that holds the whole file. Used to tell
   * the others which upload holds what's typed here.
   */
  fileText?: () => Promise<string>
  /** People came or went, or the connection changed. Null: nobody else, nothing to show */
  onView?(view: LiveView | null): void
  /** Edits made here before joining, which the room's copy is about to replace: keep them somewhere */
  onDiverged?(local: string): void | Promise<void>
}

/**
 * Join a note's live room, when the vault syncs with a server. Alone,
 * nothing is shared and the note works as usual. When someone else opens it,
 * edits and cursors flow both ways as you type. One device (the room's
 * leader) saves and uploads; the others hold the file until a save covers
 * what they typed. Returns null when the vault isn't syncing.
 *
 * Call `changed()` on the result after every edit and `selectionChanged()`
 * when the selection moves; `stop()` when the note closes.
 */
export function startLiveSession(o: LiveSessionOptions): LiveNote | null {
  const { client, sync, path, editor } = o
  const target = sync.liveTarget()
  if (!target || !path.endsWith('.md')) return null
  const fileText = o.fileText ?? (async () => editor.getMarkdown())
  let state: LiveView['state'] = 'joining'
  let peers: Peer[] = []
  let leader = false
  let held = false
  let offlineTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Another device saves while this one edits along: hold the file here.
   * Taking over saving: start from what the last saver uploaded.
   */
  const hold = (on: boolean) => {
    if (on === held) return
    held = on
    if (!on && note.saved) sync.adoptServer(path, note.saved.hash)
    sync.setLiveHeld(path, on)
  }
  const publish = () => {
    if (offlineTimer && state !== 'offline') {
      clearTimeout(offlineTimer)
      offlineTimer = null
    }
    if (state === 'offline' && held && !offlineTimer) {
      // The room is gone for a while: let file sync carry on (its rules never lose text)
      offlineTimer = setTimeout(() => {
        held = false
        sync.setLiveHeld(path, false)
      }, 30_000)
    }
    if (state === 'live') hold(note.live && !leader)
    o.onView?.(peers.length > 1 || state === 'live' ? { peers, saving: leader, state } : null)
  }
  const offPushed = sync.onPushed((p, hash) => {
    if (p !== path || !note.live || !note.isLeader) return
    // Tell the others what this upload holds, when it's exactly what's in the editor
    const version = editor.collabVersion()
    void fileText()
      .then((text) => sync.hashText(text))
      .then((h) => {
        if (h === hash && version !== null && editor.collabVersion() === version) note.announceSaved(hash, version)
      })
      .catch(() => {})
  })
  const note: LiveNote = new LiveNote({
    client,
    vault: target.vault,
    path,
    ...(o.shape ? { shape: o.shape } : {}),
    cipher: target.cipher,
    editor,
    onPeers: (p, l) => {
      peers = p
      leader = l
      publish()
    },
    onState: (s) => {
      state = s
      publish()
    },
    // Removed from the vault, or it's gone: carry on alone, and let file sync say what happened
    onGone: () => {
      held = false
      sync.setLiveHeld(path, false)
      void note.stop()
    },
    ...(o.onDiverged ? { onDiverged: o.onDiverged } : {}),
  })
  const stop = note.stop.bind(note)
  note.stop = () => {
    offPushed()
    if (offlineTimer) clearTimeout(offlineTimer)
    // What the session leaves on disk here (the editor saves this text next)
    const text = fileText().catch(() => null)
    const wasHeld = held
    held = false
    o.onView?.(null)
    // A device that followed waits to hear that its edits were saved, then takes the server's copy
    const done = stop({ waitForSave: wasHeld })
    if (wasHeld) {
      void done.then(async (saved) => {
        const t = saved ? await text : null
        const local = t !== null ? await sync.hashText(t) : null
        sync.setLiveHeld(path, false, saved && local ? { local, server: saved.hash } : undefined)
      })
    }
    return done
  }
  void note.start()
  return note
}
