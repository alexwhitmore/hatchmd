import type { CommentThread } from '@hatch/comments'
import { relativeTime } from '@hatch/comments'
import { useEffect, useRef, useState } from 'react'
import { useAutosize } from '../hooks.ts'
import { Icon } from './Icon.tsx'

/**
 * A comment thread and the box comments are typed in, as the notes app's
 * Comments panel draws them. Other apps on Hatch (the Wiki) use these with
 * their own store; styles are in controls.css (30-comments.css).
 */

export const commentSnippet = (quote: string) => {
  const q = quote.replace(/\s+/g, ' ').trim()
  return q.length > 140 ? `${q.slice(0, 140).trimEnd()}…` : q
}

/** A text box that sends on Cmd or Ctrl + Enter */
export function CommentBox({
  label,
  placeholder,
  action,
  onSubmit,
  onCancel,
  focus,
  initial = '',
  onText,
}: {
  label: string
  placeholder: string
  action: string
  onSubmit(text: string): void
  onCancel?(): void
  focus?: boolean
  /** Text typed here earlier and not sent */ initial?: string
  onText?(text: string): void
}) {
  const [text, setText] = useState(initial)
  const box = useRef<HTMLTextAreaElement>(null)
  useAutosize(box, text)
  useEffect(() => {
    if (focus) box.current?.focus()
  }, [focus])
  const send = () => {
    if (!text.trim()) return
    onSubmit(text)
    setText('')
  }
  return (
    <form
      className="h-comment-form"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <textarea
        ref={box}
        className="h-input h-comment-input"
        rows={onCancel ? 3 : 1}
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onText?.(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          } else if (e.key === 'Escape' && onCancel) {
            e.preventDefault()
            onCancel()
          }
        }}
      />
      {(onCancel || text.trim()) && (
        <div className="h-comment-form-actions">
          {onCancel && (
            <button type="button" className="h-btn sm ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="h-btn sm primary" disabled={!text.trim()}>
            {action}
          </button>
        </div>
      )}
    </form>
  )
}

export interface CommentThreadProps {
  thread: CommentThread
  /** Whether its text is still in the note (false: detached) */
  found: boolean
  active: boolean
  /** Show its text in the note */
  onSelect(): void
  onReply(text: string): void
  onResolve(resolved: boolean): void
  onDelete(): void
  /** Text typed in its reply box and not sent, kept while the panel is shut */
  unsent?: string
  onUnsent?(text: string): void
  /** Where its text lives, for the labels ("note", "page") */
  noun?: string
  /** Read it only: no reply box, resolve or delete (someone who may only read the page) */
  readOnly?: boolean
}

export function CommentThreadItem({ thread, found, active, onSelect, onReply, onResolve, onDelete, unsent, onUnsent, noun = 'note', readOnly = false }: CommentThreadProps) {
  const quote = commentSnippet(thread.anchor.quote)
  const el = useRef<HTMLLIElement>(null)
  // A thread picked in the note comes into view in the panel
  useEffect(() => {
    if (active) el.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const whole = !thread.anchor.quote
  const about = whole ? `the comment on the ${noun}` : `the comment on “${quote}”`
  return (
    <li ref={el} className={`h-comment-thread${active ? ' is-active' : ''}${thread.resolved ? ' is-resolved' : ''}`} data-thread={thread.id}>
      {whole ? null : (
        /* The way to a comment by keyboard: Tab to it, Enter shows its text in the note */
        <button
          type="button"
          className="h-comment-quote"
          aria-current={active ? 'true' : undefined}
          aria-label={found ? `Comment on “${quote}”. Go to this text in the ${noun}` : `Comment on “${quote}”. This text is no longer in the ${noun}`}
          data-tip={found ? `Show in the ${noun}` : undefined}
          onClick={onSelect}
        >
          <span className={`h-comment-quote-text${found ? '' : ' is-detached'}`}>{quote}</span>
        </button>
      )}
      {((!found && !whole) || thread.resolved) && (
        <p className="h-comment-status">
          {thread.resolved && <span className="h-badge">Resolved</span>}
          {!found && !whole && <span className="h-badge">Detached</span>}
          {!found && !whole && <span className="h-comment-status-text">This text is no longer in the {noun}.</span>}
        </p>
      )}
      <ul className="h-comment-messages">
        {thread.messages.map((m) => (
          <li key={m.id} className="h-comment-message">
            <div className="h-comment-meta">
              <span className="h-comment-author">{m.author || 'Someone'}</span>
              <time dateTime={m.at} data-tip={m.at ? new Date(m.at).toLocaleString() : undefined}>
                {relativeTime(m.at)}
              </time>
            </div>
            <p className="h-comment-text">{m.text}</p>
          </li>
        ))}
      </ul>
      {!thread.resolved && !readOnly && <CommentBox label={`Reply to ${about}`} placeholder="Reply" action="Reply" initial={unsent} onText={onUnsent} onSubmit={onReply} />}
      {readOnly ? null : (
        <div className="h-comment-actions">
          <button type="button" className="h-btn sm ghost" aria-label={`${thread.resolved ? 'Reopen' : 'Resolve'} ${about}`} onClick={() => onResolve(!thread.resolved)}>
            {!thread.resolved && <Icon name="check" size={13} />}
            {thread.resolved ? 'Reopen' : 'Resolve'}
          </button>
          <button type="button" className="h-icon-btn sm" aria-label={`Delete thread on ${whole ? `the ${noun}` : `“${quote}”`}`} data-tip="Delete thread" onClick={onDelete}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      )}
    </li>
  )
}
