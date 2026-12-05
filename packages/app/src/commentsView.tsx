import { useState, useSyncExternalStore } from 'react'
import { ADD_HOTKEY, type CommentItem, type CommentsController } from './comments.tsx'
import { CommentBox, CommentThreadItem, commentSnippet } from './components/CommentThreads.tsx'
import { Confirm, Keys, Spinner, Switch } from './components/ui.tsx'
import { hotkeyOf } from './hotkeys.ts'

/** The Comments panel's screen. Loaded after the app is up (deferred.ts); the comments themselves live in comments.tsx */

// -- Panel ------------------------------------------------------------------------------

/** A thread in the panel: the shared view, driven by this note's controller */
function Thread({ c, item, active, onDelete }: { c: CommentsController; item: CommentItem; active: boolean; onDelete(): void }) {
  const id = item.thread.id
  return (
    <CommentThreadItem
      thread={item.thread}
      found={!!item.range}
      active={active}
      onSelect={() => c.select(id, { reveal: true })}
      onReply={(t) => c.reply(id, t)}
      onResolve={(v) => c.setResolved(id, v)}
      onDelete={onDelete}
      unsent={c.unsentText(id)}
      onUnsent={(t) => c.keepUnsent(t, id)}
    />
  )
}

export function CommentsPanel({ c }: { c: CommentsController }) {
  const s = useSyncExternalStore(c.subscribe, c.get)
  const [deleting, setDeleting] = useState<string | null>(null)
  const os = c.store.platform.os
  const isMac = os === 'mac' || os === 'ios'
  const addKey = hotkeyOf(c.store.state.prefs.hotkeys, 'comments:add', ADD_HOTKEY)
  if (!s.path) return <p className="h-panel-empty">Open a note to see its comments.</p>

  const open = s.items.filter((i) => !i.thread.resolved).length
  const resolved = s.items.length - open
  const shown = s.items.filter((i) => s.showResolved || !i.thread.resolved || i.thread.id === s.active)
  const count = [`${open} open`, resolved ? `${resolved} resolved` : ''].filter(Boolean).join(', ')

  return (
    <div className="h-comments">
      <div className="h-comments-head">
        <span className="h-comments-count" role="status">
          {s.loading ? (
            <span className="h-wait">
              <Spinner /> Loading
            </span>
          ) : (
            count
          )}
        </span>
        <span className="h-comments-toggle">
          <span aria-hidden="true">Show resolved</span>
          <Switch checked={s.showResolved} onChange={(v) => c.setShowResolved(v)} label="Show resolved" />
        </span>
      </div>
      {s.broken && (
        <p className="h-form-error" role="alert">
          The comments for this note could not be read. They are left as they are.
        </p>
      )}
      {s.draft && (
        <section className="h-comment-thread h-comment-draft is-active" aria-label="New comment">
          <p className="h-comment-quote">
            <span className="h-comment-quote-text">{commentSnippet(s.draft.anchor.quote)}</span>
          </p>
          <CommentBox
            key={s.draft.key}
            focus={s.draft.focus}
            label="Comment"
            placeholder="Write a comment"
            action="Comment"
            initial={c.unsentText()}
            onText={(t) => c.keepUnsent(t)}
            onSubmit={(t) => c.submitDraft(t)}
            onCancel={() => c.cancelDraft()}
          />
        </section>
      )}
      {!s.loading && !s.draft && !shown.length && !s.broken && (
        <p className="h-panel-empty h-comments-empty">
          {resolved ? 'No open comments. ' : 'No comments yet. '}
          {addKey ? (
            <>
              To add one, select some text in the note and press <Keys hotkey={addKey} isMac={isMac} />, or choose Comment in the toolbar.
            </>
          ) : (
            'To add one, select some text in the note and choose Comment in the toolbar.'
          )}
        </p>
      )}
      <ol className="h-comments-list" aria-label="Comments">
        {shown.map((item) => (
          <Thread key={item.thread.id} c={c} item={item} active={item.thread.id === s.active} onDelete={() => setDeleting(item.thread.id)} />
        ))}
      </ol>
      <Confirm
        open={deleting !== null}
        title="Delete this thread?"
        body="The comment and its replies are removed. Your note stays as it is."
        action="Delete"
        onResult={(ok) => {
          if (ok && deleting) c.remove(deleting)
          setDeleting(null)
        }}
      />
    </div>
  )
}

// -- Plugin -----------------------------------------------------------------------------
