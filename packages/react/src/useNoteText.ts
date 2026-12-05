import { NoteGone, type Notes, splitNote, titleHeading } from '@hatch/team-model'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface NoteText {
  /** The note's text below its properties, or null while it's read */
  body: string | null
  /** Call on every change: saved a moment after typing stops, and at once when the note closes */
  onChange(body: string): void
  /** The last save failed; it's tried again every few seconds */
  failed: boolean
  /** Someone changed the same lines while you typed: where their version was kept */
  conflict: string | null
}

/**
 * A note's text for an editor, saved under its properties as you type. When
 * someone else changes the note (sync, an agent, another tab), the editor
 * takes the new text unless you're mid-edit; then both are merged when the
 * edit saves. A rename or move of the note saves what's typed first.
 *
 *   const { body, onChange } = useNoteText(notes, 'Docs/Plan.md')
 *   return body === null ? null : <HatchEditor value={body} onChange={onChange} />
 */
export function useNoteText(notes: Notes, path: string, { delay = 400, title }: { delay?: number; title?: string } = {}): NoteText {
  const vault = notes.vault
  const [body, setBody] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  // The text on disk as far as this editor knows: its own saves don't come back as outside changes,
  // and it's the base an outside change is merged against
  const saved = useRef<string | null>(null)
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; body: string } | null>(null)
  const flushRef = useRef<() => Promise<void>>(async () => {})
  // A first line `# <title>` is kept in the file but not shown: the app shows the title above the editor
  const titleRef = useRef(title)
  titleRef.current = title
  const head = useRef('')
  // Another note: start from nothing, never from the last note's text
  const [shown, setShown] = useState(path)
  if (shown !== path) {
    setShown(path)
    setBody(null)
    setFailed(false)
    setConflict(null)
  }

  useEffect(() => {
    let live = true
    saved.current = null
    const shownPart = (full: string) => {
      const t = titleRef.current
      const r = t ? titleHeading(full, t) : { head: '', rest: full }
      head.current = r.head
      return r.rest
    }
    /** Save what's typed now. A failed save keeps it waiting, says so, tries again, and rejects (a rename stops on it) */
    const flush = async () => {
      const p = pending.current
      if (!p) return
      clearTimeout(p.timer)
      pending.current = null
      try {
        const r = await notes.saveBody(path, p.body, saved.current)
        // A save that lands after this note closed (another note may be open now) leaves that one's base alone
        if (live) saved.current = r.text
        if (live) setFailed(false)
        if (live && r.conflict) setConflict(r.conflict)
        // Merged with someone else's change: show the merged text
        if (live && r.text !== p.body && !pending.current) setBody(shownPart(r.text))
      } catch (e) {
        // A note that's gone can't be saved: no retrying forever. What was typed is kept in a copy (saveBody)
        if (!(e instanceof NoteGone) && !pending.current) pending.current = { body: p.body, timer: setTimeout(() => void flush().catch(() => {}), 3000) }
        if (live) setFailed(true)
        throw e
      }
    }
    flushRef.current = flush
    const load = async () => {
      const text = await vault.read(path).catch(() => null)
      if (text === null) return
      const next = splitNote(text).body
      // Mid-edit, the outside change is merged in when the edit saves (saveBody), not dropped
      if (!live || pending.current || next === saved.current) return
      saved.current = next
      setBody(shownPart(next))
    }
    void load()
    const off = vault.on((e) => {
      if ((e.type === 'changed' && e.path === path) || (e.type === 'reindexed' && e.changed.includes(path))) void load()
    })
    const offFlush = notes.onFlush(path, flush)
    return () => {
      live = false
      off()
      offFlush()
      // Leaving the note saves what's typed at once
      void flush().catch(() => {})
    }
  }, [path, notes, vault])

  const onChange = useCallback(
    (md: string) => {
      if (pending.current) clearTimeout(pending.current.timer)
      // The text shown follows the editor, so a later change back to an earlier text (a restore) still reaches it
      setBody(md)
      pending.current = { body: head.current + md, timer: setTimeout(() => void flushRef.current().catch(() => {}), delay) }
    },
    [delay],
  )

  return { body, onChange, failed, conflict }
}
