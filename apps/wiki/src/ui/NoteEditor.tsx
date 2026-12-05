import { basename, stripExt } from '@hatch/vault'
import type { CommentThread } from '@hatch/comments'
import { commentRange, type CommentRange, type Editor, type LinkCandidate, resolveAnchors, revealRange, setCommentRanges, type TextAnchor } from '@hatch/editor'
import { HatchEditor } from '@hatch/editor/react'
import { type LiveNote, type LiveView, startLiveSession } from '@hatch/live'
import { useNoteText } from '@hatch/react'
import { setBody, splitNote, titleHeading } from '@hatch/team-model'
import { TEMPLATES } from '@hatch/wiki-model'
import { useCallback, useEffect, useRef } from 'react'
import { go, useCloud, useSession } from './state.ts'

/** A page's comment threads, highlighted in its text (PageView keeps them) */
export interface EditorComments {
  threads: readonly CommentThread[]
  active: string | null
  /** Text picked for a comment not sent yet, highlighted while it's written */
  draft: TextAnchor | null
  /** Bring a thread's text into view: a new object each time it's asked */
  reveal: { id: string } | null
  onComment(sel: TextAnchor): void
  onClick(id: string): void
  /** The threads whose text is still on the page */
  onFound(ids: string[]): void
}
const DRAFT = 'draft'

/**
 * A page's text in the Hatch editor (the / menu, [[links]], tables, code),
 * saved under its properties as you type, and merged with changes someone
 * else made meanwhile (useNoteText).
 */
export function NoteEditor({
  path,
  placeholder,
  readOnly,
  comments,
  onLive,
}: {
  path: string
  placeholder: string
  readOnly?: boolean
  comments?: EditorComments
  onLive?(view: LiveView | null): void
}) {
  const session = useSession()
  const { wiki, cloud } = session
  const vault = wiki.vault
  const title = basename(stripExt(path))
  const { body, onChange, failed, conflict } = useNoteText(wiki.notes, path, { title })
  const ed = useRef<Editor | null>(null)
  const latest = useRef(comments)
  latest.current = comments
  const onLiveRef = useRef(onLive)
  onLiveRef.current = onLive

  // Editing together: in a wiki that syncs, a page you can change joins its live room, so people on it
  // see each other's typing and cursors. Alone, nothing is shared and saving works as before
  const live = useRef<LiveNote | null>(null)
  // Following someone else's saves: the room is the page's text, so the file (which this device only mirrors) never
  // replaces what's in the editor. A replace here would go to everyone as an edit and could undo their latest typing
  const following = useRef(false)
  const linked = useCloud().sync.remote?.id ?? null
  const ready = body !== null
  useEffect(() => {
    const editor = ed.current
    const client = cloud.live()
    const sync = cloud.sync
    if (!ready || readOnly || !linked || !editor || !client || !sync) return
    const note = startLiveSession({
      client,
      sync,
      path,
      editor,
      // The wiki's editor holds a page without its properties and title line: wiki pages meet in rooms of their own
      shape: 'wiki',
      // The file as saving would write it now: its properties and title line from the disk, the text from the editor
      fileText: async () => {
        const disk = await vault.read(path)
        return setBody(disk, titleHeading(splitNote(disk).body, title).head + editor.getMarkdown())
      },
      onView: (view) => {
        following.current = !!view && view.state === 'live' && !view.saving
        onLiveRef.current?.(view)
      },
      // Typed here before joining, and the room's copy wins: kept whole (properties and title line too) as a page beside
      // this one, so a draft stays a draft and keeps its writer. A collection's overview keeps its copy inside the collection
      onDiverged: async (local) => {
        const disk = await vault.read(path)
        const where = path.includes('/') ? path : `${path.slice(0, -3)}/${path.slice(0, -3)}.md`
        const copy = vault.freePath(where.replace(/\.md$/, ' (my changes).md'))
        await vault.write(copy, setBody(disk, titleHeading(splitNote(disk).body, title).head + local))
        session.fail(new Error(`Someone else had this page open. Your changes from before are kept in "${basename(stripExt(copy))}".`), 'Kept your changes')
      },
    })
    live.current = note
    return () => {
      live.current = null
      following.current = false
      void note?.stop()
    }
  }, [cloud, vault, path, title, ready, readOnly, linked])

  // Find each thread's text as the page is now, and highlight it. Open threads only, and a resolved one while it's looked at
  const resolve = useCallback(() => {
    const c = latest.current
    const view = ed.current?.view
    if (!c || !view) return
    const found = resolveAnchors(view.state.doc, c.threads)
    const ranges: CommentRange[] = found.flatMap(({ item, range }) =>
      range && item.anchor.quote && (!item.resolved || item.id === c.active) ? [{ id: item.id, ...range, active: item.id === c.active }] : [],
    )
    const drafting = c.draft ? resolveAnchors(view.state.doc, [{ anchor: c.draft }])[0]!.range : null
    if (drafting) ranges.push({ id: DRAFT, ...drafting, active: true })
    setCommentRanges(view, ranges)
    c.onFound(found.flatMap(({ item, range }) => (range ? [item.id] : [])))
  }, [])
  useEffect(resolve, [resolve, ready, comments?.threads, comments?.active, comments?.draft])
  // While typing the editor keeps highlights in place; they're found again a moment later
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const changed = (text: string) => {
    onChange(text)
    live.current?.changed()
    clearTimeout(timer.current)
    timer.current = setTimeout(resolve, 250)
  }
  const reveal = comments?.reveal
  useEffect(() => {
    const view = ed.current?.view
    const r = reveal && view ? commentRange(view, reveal.id) : null
    if (view && r) revealRange(view, r.from)
  }, [reveal, ready])

  // Pages to link to: the wiki's, not templates or hidden files
  const candidates = (): LinkCandidate[] =>
    wiki
      .pages()
      .filter((n) => n.path !== path)
      .map((n): LinkCandidate => ({ target: n.name, title: n.name, folder: n.folder, mtime: n.mtime }))
      // The wiki's members come first after @
      .concat(people().map((m) => ({ target: m, title: m, folder: '', person: true })))
  const people = () => wiki.info().members.filter((m) => m.toLowerCase() !== 'agent' && !vault.resolveLink(m, path))

  if (body === null) return <div className="t-editor" aria-busy="true" />
  return (
    <>
      {conflict ? (
        <p className="t-save-failed" role="alert">
          Someone changed the same lines while you were typing. Yours is saved here, theirs is kept in {conflict}.
        </p>
      ) : null}
      {failed ? (
        <p className="t-save-failed" role="alert">
          Couldn't save the latest changes. Trying again.
        </p>
      ) : null}
      <HatchEditor
        key={path}
        className="t-editor"
        value={following.current ? undefined : body}
        onChange={changed}
        editorRef={ed}
        editable={!readOnly}
        placeholder={placeholder}
        onSelectionChange={() => live.current?.selectionChanged()}
        onComment={comments && !readOnly ? (sel) => latest.current?.onComment({ quote: sel.quote, prefix: sel.prefix, suffix: sel.suffix }) : undefined}
        onCommentClick={comments ? (id) => id !== DRAFT && latest.current?.onClick(id) : undefined}
        linkExists={(t) => vault.resolveLink(t, path) !== null || people().includes(t)}
        linkCandidates={candidates}
        onOpenLink={(t) => {
          const to = vault.resolveLink(t.split('#')[0]!, path)
          if (to) go({ kind: 'page', path: to })
        }}
        newLinkNoun="page"
        onCreateNote={(name) => {
          // A link to a page that isn't there yet makes it, next to this one
          const parent = path.startsWith(`${TEMPLATES}/`) ? null : path.split('/')[0]!
          if (parent)
            void wiki.createPage(parent, { title: name, by: session.me || 'Someone' }).then((made) => {
              // What you write, you follow, as with New page
              if (session.cloud.canWrite('.hatch/wiki/inbox/')) void wiki.inbox.followAlong(session.me, made).catch(() => {})
            })
        }}
      />
    </>
  )
}
