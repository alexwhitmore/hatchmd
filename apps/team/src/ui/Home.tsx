import { TaskMeta } from './ProjectView.tsx'
import { routeHref, useSession, useVaultVersion } from './state.ts'

/** What's on your plate: your open tasks, and what changed lately */
export function Home() {
  const { team, me } = useSession()
  useVaultVersion()
  const info = team.info()
  const open = team
    .tasks()
    .filter((t) => t.assignee === me && !/^(done|canceled)$/i.test(t.status))
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  // One row per channel (its days are separate notes), newest first. Walks the whole list, so one busy
  // channel's many days can't crowd out everything else
  const seen = new Set<string>()
  const recent: ReturnType<typeof team.vault.recent> = []
  for (const n of team.vault.recent(Number.POSITIVE_INFINITY)) {
    if (recent.length === 8) break
    const key = n.path.startsWith('Chat/') ? `chat:${n.path.split('/')[1]}` : n.path
    if (n.path === 'Team.md' || seen.has(key)) continue
    seen.add(key)
    recent.push(n)
  }
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>{info.name}</h1>
      </header>
      <section className="t-related" aria-labelledby="t-mine">
        <h2 id="t-mine">Assigned to you</h2>
        {open.length ? (
          <ul>
            {open.map((t) => (
              <li key={t.path}>
                <a className="t-row" href={routeHref({ kind: 'task', path: t.path })}>
                  <span className="t-row-title">{t.title}</span>
                  <span className="t-status">{t.status}</span>
                  <TaskMeta task={t} />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-quiet">Nothing open is assigned to you.</p>
        )}
      </section>
      <section className="t-related" aria-labelledby="t-recent">
        <h2 id="t-recent">Changed lately</h2>
        <ul>
          {recent.map((n) => (
            <li key={n.path}>
              <a className="t-row" href={routeHref({ kind: 'open', path: n.path })}>
                <span className="t-row-title">{n.path.startsWith('Chat/') ? `#${n.path.split('/')[1]}` : n.name}</span>
                <span className="t-quiet">{kindLabel(team.kindOf(n.path), n.path)}</span>
                <time className="t-quiet t-when" dateTime={new Date(n.mtime).toISOString()} data-tip={new Date(n.mtime).toLocaleString()}>
                  {ago(n.mtime)}
                </time>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

const kindLabel = (kind: string, path: string) => (path.startsWith('Chat/') ? 'Channel' : kind === 'task' ? `Task in ${path.split('/')[1]}` : kind === 'project' ? 'Project' : 'Page')

/** "Just now", "5 minutes ago", "Yesterday", then the date */
function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (s < 60) return 'Just now'
  const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  if (s < 3600) return up(rtf.format(-Math.floor(s / 60), 'minute'))
  if (s < 86400) return up(rtf.format(-Math.floor(s / 3600), 'hour'))
  if (s < 7 * 86400) return up(rtf.format(-Math.floor(s / 86400), 'day'))
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
