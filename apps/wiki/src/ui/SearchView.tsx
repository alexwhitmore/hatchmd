import { Select, SwitchRow } from '@hatch/app/ui'
import { useMemo, useState } from 'react'
import { go, type Route, useSession, useVaultVersion } from './state.ts'

type SearchRoute = Extract<Route, { kind: 'search' }>

/** Search as a page: the query and filters are in the address, so a search can be shared and comes back on reload */
export function SearchView({ route }: { route: SearchRoute }) {
  const { wiki, me } = useSession()
  const version = useVaultVersion()
  // Typing changes the address in place, so back leaves search instead of stepping through each letter
  const [q, setQ] = useState(route.q)
  const [shown, setShown] = useState(route.q)
  if (shown !== route.q) {
    setShown(route.q)
    setQ(route.q)
  }
  const set = (patch: Partial<SearchRoute>) => go({ ...route, q, ...patch }, true)
  const hits = useMemo(() => wiki.search(q, { me, collection: route.collection, archived: route.archived }), [wiki, q, me, route.collection, route.archived, version])
  const [at, setAt] = useState(0)
  const options = [{ value: '', label: 'All collections' }, ...wiki.collections().map((c) => ({ value: c.folder, label: c.name }))]
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Search</h1>
      </header>
      <input
        id="w-search-field"
        className="h-input w-search-field"
        type="search"
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls="w-hits"
        aria-activedescendant={hits[at] ? `w-hit-${at}` : undefined}
        aria-label="Search the wiki"
        placeholder="Search the wiki"
        autoFocus
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setAt(0)
          set({ q: e.target.value })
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
          if (e.key === 'Enter' && hits[at]) go({ kind: 'page', path: hits[at].path })
        }}
      />
      <div className="w-filters">
        <Select label="Collection" value={route.collection ?? ''} options={options} onChange={(v) => set({ collection: v || undefined })} size="sm" />
        <SwitchRow className="w-filter-switch" label="Include archived" checked={!!route.archived} onChange={(v) => set({ archived: v || undefined })} />
      </div>
      <div id="w-hits" role="listbox" aria-label="Results" className="t-hits">
        {hits.map((h, i) => (
          <div
            key={h.path}
            id={`w-hit-${i}`}
            role="option"
            tabIndex={-1}
            aria-selected={i === at}
            className="t-hit"
            onPointerMove={() => setAt(i)}
            onClick={() => go({ kind: 'page', path: h.path })}
            onKeyDown={(e) => e.key === 'Enter' && go({ kind: 'page', path: h.path })}
          >
            <span className="t-hit-title">
              {h.title}
              {h.draft ? <span className="w-badge">Draft</span> : null}
              {h.archived ? <span className="w-badge">Archived</span> : null}
            </span>
            <span className="t-quiet">{h.collection}</span>
            {h.snippet ? <span className="t-hit-snippet">{h.snippet}</span> : null}
          </div>
        ))}
      </div>
      {q.trim() && !hits.length ? <p className="t-quiet t-hit-none">Nothing matches</p> : null}
    </div>
  )
}
