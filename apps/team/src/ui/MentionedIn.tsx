import { dayOf, threadOf } from '@hatch/team-model'
import { routeHref, useSession } from './state.ts'

/** Everything that links here: docs, tasks and chat messages, from the vault's backlinks */
export function MentionedIn({ path }: { path: string }) {
  const { team } = useSession()
  const notes = team.mentionedIn(path)
  if (!notes.length) return null
  return (
    <section className="t-related" aria-labelledby="t-mentioned">
      <h2 id="t-mentioned">Mentioned in</h2>
      <ul>
        {notes.map((n) => {
          const day = dayOf(n.path)
          const thread = threadOf(n.path)
          const label = day ? `#${day.channel} on ${day.day}` : thread ? `A thread in #${thread.channel}` : n.name
          const kind = team.kindOf(n.path)
          return (
            <li key={n.path}>
              <a className="t-row" href={routeHref({ kind: 'open', path: n.path })}>
                <span className="t-row-title">{label}</span>
                <span className="t-quiet">{kind === 'chat' ? 'Chat' : kind === 'task' ? 'Task' : kind === 'project' ? 'Project' : 'Doc'}</span>
              </a>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
