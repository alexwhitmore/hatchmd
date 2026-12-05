import { Button } from '@hatch/app/ui'
import type { InboxItem } from '@hatch/wiki-model'
import { attempt } from './actions.ts'
import { useInbox } from './hooks.ts'
import { ago, routeHref, useCanEdit, useCloud, useSession } from './state.ts'

const WHAT: Record<InboxItem['kind'], string> = {
  mention: 'mentioned you on',
  reply: 'replied on',
  comment: 'commented on',
  edit: 'changed',
}

/**
 * What needs you: mentions and replies anywhere, and comments on and changes
 * to the pages and collections you follow. You follow what you write and
 * comment on; Follow on a page or collection adds more.
 */
export function InboxView() {
  const session = useSession()
  const { wiki, me } = session
  const items = useInbox()
  const shared = !!useCloud().sync.remote
  const canMark = useCanEdit('.hatch/wiki/inbox/')
  const unread = items.filter((i) => i.unread).length
  // Read up to the newest item shown: its time comes from the server or another device, not this clock
  const newest = new Date(Math.max(0, ...items.map((i) => Date.parse(i.at))))
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Inbox</h1>
        {unread && canMark ? (
          <div className="t-head-actions">
            <Button size="sm" onClick={() => attempt(session, wiki.inbox.markRead(me, newest), "Couldn't mark the inbox read")}>
              Mark all read
            </Button>
          </div>
        ) : null}
      </header>
      <p className="t-quiet">
        {shared
          ? 'Mentions, replies, and comments on and changes to what you follow, from the last 30 days.'
          : 'Mentions, replies, and comments on what you follow, from the last 30 days. Changes show once the wiki syncs with a team.'}
      </p>
      {!me ? (
        <p className="t-quiet">Pick your name first, so the inbox knows who you are.</p>
      ) : items.length ? (
        <ul className="w-list">
          {items.map((i) => {
            const page = wiki.page(i.path)
            return (
              <li key={`${i.kind}:${i.path}:${i.thread ?? ''}:${i.at}`}>
                <a className={`t-row w-mention${i.unread ? ' w-unread' : ''}`} href={routeHref({ kind: 'page', path: i.path, ...(i.thread ? { thread: i.thread } : {}) })}>
                  <span className="w-unread-dot" aria-hidden="true" />
                  <span className="t-row-title">
                    <strong>{i.by || 'Someone'}</strong> {WHAT[i.kind]} {page?.title ?? i.path.replace(/\.md$/, '')}
                    {i.unread ? <span className="h-visually-hidden">, new</span> : null}
                  </span>
                  {i.text ? <span className="t-quiet w-mention-text">{i.text}</span> : <span className="w-mention-text" />}
                  <time className="t-quiet t-when" dateTime={i.at} data-tip={new Date(i.at).toLocaleString()}>
                    {ago(Date.parse(i.at))}
                  </time>
                </a>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="t-quiet">Nothing new. Follow a page or collection from its menu to hear about it here.</p>
      )}
    </div>
  )
}
