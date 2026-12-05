import { CommentBox, CommentThreadItem, commentSnippet, Confirm, IconButton, Switch } from '@hatch/app/ui'
import { addReply, addThread, type CommentFile, type CommentThread, deleteThread, setResolved } from '@hatch/comments'
import type { TextAnchor } from '@hatch/editor'
import { useState } from 'react'
import { attempt } from './actions.ts'
import { useCanEdit, useSession } from './state.ts'

/** A whole-page comment has no quote: it's about the page, not a piece of its text */
const PAGE: TextAnchor = { quote: '', prefix: '', suffix: '' }

export interface CommentsPanelProps {
  path: string
  file: CommentFile
  broken: boolean
  /** Threads whose text is still on the page */
  found: readonly string[]
  active: string | null
  draft: TextAnchor | null
  onSelect(id: string): void
  onDraftDone(id: string | null): void
  onClose(): void
}

/**
 * A page's comments, beside it: threads on its text (highlighted in the page)
 * and on the page as a whole, replies, resolve and delete. Kept in
 * .hatch/comments/ as the notes app keeps them, so both show the same threads.
 */
export function CommentsPanel({ path, file, broken, found, active, draft, onSelect, onDraftDone, onClose }: CommentsPanelProps) {
  const session = useSession()
  const { wiki, me } = session
  // Comments live in .hatch/comments, so they follow your role in the wiki (as the Access dialog says),
  // not a collection's rule: a viewer of the shared wiki reads them and can't add any
  const canComment = useCanEdit('.hatch/comments')
  const [showResolved, setShowResolved] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const by = me || 'Someone'
  const change = (fn: (f: CommentFile) => CommentFile) => {
    const run = wiki.comments.edit(path, fn)
    attempt(session, run, "Couldn't save the comment")
    return run
  }
  // A page you comment on or reply on, you follow: replies and later comments reach your inbox
  const follow = () => {
    if (session.cloud.canWrite('.hatch/wiki/inbox/')) void wiki.inbox.followAlong(me, path).catch(() => {})
  }
  const add = (anchor: TextAnchor, text: string) => {
    let id: string | null = null
    void change((f) => {
      const r = addThread(f, anchor, by, text.trim())
      id = r.id
      return r.file
    }).then(
      () => {
        onDraftDone(id)
        follow()
      },
      () => {},
    )
  }

  const open = file.threads.filter((t) => !t.resolved).length
  const resolved = file.threads.length - open
  const shown = file.threads.filter((t) => showResolved || !t.resolved || t.id === active)
  const count = [`${open} open`, resolved ? `${resolved} resolved` : ''].filter(Boolean).join(', ')
  const isFound = (t: CommentThread) => !t.anchor.quote || found.includes(t.id)

  return (
    <aside className="w-comments" aria-label="Comments">
      <div className="w-comments-bar">
        <h2>Comments</h2>
        <IconButton icon="x" label="Close comments" onClick={onClose} />
      </div>
      <div className="h-comments">
        <div className="h-comments-head">
          <span className="h-comments-count" role="status">
            {count}
          </span>
          {resolved ? (
            <span className="h-comments-toggle">
              <span aria-hidden="true">Show resolved</span>
              <Switch checked={showResolved} onChange={setShowResolved} label="Show resolved" />
            </span>
          ) : null}
        </div>
        {broken ? (
          <p className="h-form-error" role="alert">
            The comments for this page can't be read. They are left as they are.
          </p>
        ) : null}
        {draft && !broken && canComment ? (
          <section className="h-comment-thread h-comment-draft is-active" aria-label="New comment">
            <p className="h-comment-quote">
              <span className="h-comment-quote-text">{commentSnippet(draft.quote)}</span>
            </p>
            <CommentBox
              key={draft.quote + draft.prefix}
              focus
              label="Comment"
              placeholder="Write a comment. @Name mentions someone"
              action="Comment"
              onSubmit={(t) => add(draft, t)}
              onCancel={() => onDraftDone(null)}
            />
          </section>
        ) : null}
        {!draft && !shown.length && !broken ? (
          <p className="h-panel-empty h-comments-empty">
            {resolved ? 'No open comments.' : canComment ? 'No comments yet. Select text on the page and choose Comment, or comment on the whole page below.' : 'No comments yet.'}
          </p>
        ) : null}
        <ol className="h-comments-list" aria-label="Threads">
          {shown.map((t) => (
            <CommentThreadItem
              key={t.id}
              thread={t}
              found={isFound(t)}
              active={t.id === active}
              noun="page"
              readOnly={!canComment}
              onSelect={() => onSelect(t.id)}
              onReply={(text) => void change((f) => addReply(f, t.id, by, text.trim())).then(follow, () => {})}
              onResolve={(r) => void change((f) => setResolved(f, t.id, r)).catch(() => {})}
              onDelete={() => setDeleting(t.id)}
            />
          ))}
        </ol>
        {broken ? null : canComment ? (
          <CommentBox label="Comment on this page" placeholder="Comment on the page" action="Comment" onSubmit={(t) => add(PAGE, t)} />
        ) : (
          <p className="h-help">You can read comments here. Ask the wiki's owner for edit access to add them.</p>
        )}
      </div>
      <Confirm
        open={deleting !== null}
        title="Delete this thread?"
        body="The comment and its replies are removed. The page stays as it is."
        action="Delete"
        onResult={(ok) => {
          const id = deleting
          setDeleting(null)
          if (ok && id) void change((f) => deleteThread(f, id)).catch(() => {})
        }}
      />
    </aside>
  )
}
