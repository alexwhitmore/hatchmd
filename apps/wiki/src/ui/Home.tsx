import { Button } from '@hatch/app/ui'
import { mentions } from '@hatch/comments'
import { newPage } from './actions.ts'
import { useStars } from './hooks.ts'
import { ago, routeHref, useCanEdit, useSession, useVaultVersion } from './state.ts'
import { useMentions } from './useComments.ts'

/** Your starred pages, then what changed lately across the wiki */
export function Home() {
  const session = useSession()
  const { wiki, me } = session
  useVaultVersion()
  const stars = useStars()
  const mentioned = useMentions(me)
  const info = wiki.info()
  const recent = wiki.recent(me, 25)
  const first = wiki.collections()[0]
  const canAdd = useCanEdit(`${first?.folder ?? ''}/`)
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>{info.name}</h1>
        {first && canAdd ? (
          <div className="t-head-actions">
            <Button size="sm" variant="primary" icon="plus" onClick={() => void newPage(session, first.folder)}>
              New page
            </Button>
          </div>
        ) : null}
      </header>
      {mentioned.length ? (
        <section className="t-related" aria-labelledby="w-mentions">
          <h2 id="w-mentions">Mentions</h2>
          <ul>
            {mentioned.map(({ note, thread }) => {
              const m = thread.messages.findLast((x) => x.author !== me && mentions(x.text, me)) ?? thread.messages.at(-1)!
              const page = wiki.page(note)
              return (
                <li key={`${note}#${thread.id}`}>
                  <a className="t-row w-mention" href={routeHref({ kind: 'page', path: note, thread: thread.id })}>
                    <span className="t-row-title">
                      <strong>{m.author || 'Someone'}</strong> on {page?.title ?? note.replace(/\.md$/, '')}
                    </span>
                    <span className="t-quiet w-mention-text">{m.text}</span>
                    <time className="t-quiet t-when" dateTime={m.at} data-tip={new Date(m.at).toLocaleString()}>
                      {ago(Date.parse(m.at))}
                    </time>
                  </a>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      {stars.length ? (
        <section className="t-related" aria-labelledby="w-starred">
          <h2 id="w-starred">Starred</h2>
          <ul className="w-cards">
            {stars.flatMap((p) => {
              const page = wiki.page(p)
              return page
                ? [
                    <li key={p}>
                      <a className="w-card" href={routeHref({ kind: 'page', path: p })}>
                        <span className="w-card-icon" aria-hidden>
                          {page.icon ?? '📄'}
                        </span>
                        <span className="w-card-title">{page.title}</span>
                        <span className="t-quiet">{page.collection}</span>
                      </a>
                    </li>,
                  ]
                : []
            })}
          </ul>
        </section>
      ) : null}
      <section className="t-related" aria-labelledby="w-recent">
        <h2 id="w-recent">Recently updated</h2>
        <ul>
          {recent.map((n) => {
            const p = wiki.page(n.path)
            return (
              <li key={n.path}>
                <a className="t-row" href={routeHref({ kind: 'page', path: n.path })}>
                  <span className="t-row-title">{n.name}</span>
                  {p?.draft ? <span className="w-badge">Draft</span> : null}
                  <span className="t-quiet">{n.path.split('/')[0]!.replace(/\.md$/i, '')}</span>
                  <time className="t-quiet t-when" dateTime={new Date(n.mtime).toISOString()} data-tip={new Date(n.mtime).toLocaleString()}>
                    {ago(n.mtime)}
                  </time>
                </a>
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
