import { Dialog } from '@hatch/app/ui'
import { useVaultSearch } from '@hatch/react'
import { dayOf, threadOf } from '@hatch/team-model'
import { useState } from 'react'
import { go, useSession } from './state.ts'

/** One search over tasks, docs and chat: tasks by their properties, then the vault's full-text index */
export function Search({ open, onClose }: { open: boolean; onClose(): void }) {
  const { team } = useSession()
  const { query: q, setQuery: setQ, results: found } = useVaultSearch()
  // Before anything is typed: what changed lately, so the box is never empty
  const recent = q.trim()
    ? []
    : team.vault
        .allNotes()
        .filter((n) => !team.isThreadFolder(n.path) && ['task', 'project', 'doc'].includes(team.kindOf(n.path)))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 8)
        .map((n) => ({ path: n.path, title: n.name, snippet: '' }))
  const hits = q.trim() ? found : recent
  const [at, setAt] = useState(0)
  const pick = (path: string) => {
    onClose()
    setQ('')
    go({ kind: 'open', path })
  }
  const label = (path: string, title: string) => {
    const d = dayOf(path)
    const t = threadOf(path)
    const kind = team.kindOf(path)
    if (d) return { title: `#${d.channel}`, kind: `Chat, ${d.day}` }
    if (t) return { title: `#${t.channel}`, kind: 'Thread' }
    const task = kind === 'task' ? team.task(path) : null
    return { title: task ? `${task.id ? `${task.id} ` : ''}${task.title}` : title, kind: kind === 'task' ? 'Task' : kind === 'project' ? 'Project' : 'Doc' }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Search" hideTitle className="t-search-dialog">
      <input
        className="h-input"
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls="t-search-hits"
        aria-activedescendant={hits[at] ? `t-hit-${at}` : undefined}
        aria-label="Search tasks, docs and chat"
        placeholder="Search tasks, docs and chat"
        value={q}
        autoFocus
        onChange={(e) => {
          setQ(e.target.value)
          setAt(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setAt((i) => Math.min(i + 1, hits.length - 1))
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            setAt((i) => Math.max(i - 1, 0))
          }
          if (e.key === 'Enter' && hits[at]) pick(hits[at].path)
        }}
      />
      {recent.length ? <p className="t-hits-head">Recent</p> : null}
      <div id="t-search-hits" role="listbox" aria-label={q.trim() ? 'Results' : 'Recent'} className="t-hits">
        {hits.map((h, i) => {
          const l = label(h.path, h.title)
          return (
            <div
              key={h.path}
              id={`t-hit-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              className="t-hit"
              onPointerMove={() => setAt(i)}
              onClick={() => pick(h.path)}
              onKeyDown={(e) => e.key === 'Enter' && pick(h.path)}
            >
              <span className="t-hit-title">{l.title}</span>
              <span className="t-quiet">{l.kind}</span>
              {h.snippet ? <span className="t-hit-snippet">{h.snippet}</span> : null}
            </div>
          )
        })}
      </div>
      {q.trim() && !hits.length ? <p className="t-quiet t-hit-none">Nothing matches</p> : null}
    </Dialog>
  )
}
