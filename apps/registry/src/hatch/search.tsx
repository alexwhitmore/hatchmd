'use client'

import { useHatch, useVaultSearch, useWebMcpTools } from '@hatch/react'
import { useEffect, useId, useState } from 'react'

/**
 * Search over the vault: tasks by id, status, assignee or label first, then
 * every note by its text. Arrow keys move, Enter picks, Escape closes.
 *
 * The AI built into the browser can search and open a result (WebMCP tools
 * `search_vault` and `open_result`). With two searches on a page, give each
 * its own `agentName`.
 */
export function VaultSearch({ onPick, className = '', agentName = 'search' }: { onPick(path: string): void; className?: string; agentName?: string }) {
  const { query, setQuery, results } = useVaultSearch()
  const { team, vault } = useHatch()
  useWebMcpTools([
    {
      name: agentName === 'search' ? 'search_vault' : `${agentName}_vault`,
      description: 'Search tasks (by id, status, assignee or label), docs and chat. Returns paths, titles and a snippet, best first.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: (input: { query: string }) => team.search(input.query, 20),
    },
    {
      name: agentName === 'search' ? 'open_result' : `${agentName}_open_result`,
      description: 'Open a search result on screen, by its path.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      execute: (input: { path: string }) => {
        // Only a note that's there, so the app is never handed a made-up path
        if (!vault.get(input.path)) throw new Error(`There's no note at "${input.path}". Search first and use a path it gives.`)
        onPick(input.path)
        return `Opened ${input.path}`
      },
    },
  ])
  const [at, setAt] = useState(0)
  const [open, setOpen] = useState(true)
  const id = useId()
  const shown = open ? results : []
  const pick = (path: string) => {
    onPick(path)
    setQuery('')
  }
  // The active result stays in view as the arrow keys move through a long list
  useEffect(() => {
    document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' })
  }, [at, id])
  return (
    <div
      className={`relative ${className}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <input
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={`${id}-results`}
        aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}
        aria-label="Search"
        placeholder="Search tasks, docs and chat"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setAt(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setOpen(true)
            setAt((i) => Math.max(0, Math.min(i + 1, results.length - 1)))
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            setAt((i) => Math.max(i - 1, 0))
          }
          if (e.key === 'Enter' && shown[at]) pick(shown[at].path)
          if (e.key === 'Escape' && shown.length) {
            e.preventDefault()
            setOpen(false)
          }
        }}
        className="h-9 w-full rounded-md border border-input bg-transparent shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 px-3 text-sm outline-none placeholder:text-muted-foreground"
      />
      <div
        id={`${id}-results`}
        role="listbox"
        aria-label="Results"
        className="absolute inset-x-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md empty:hidden"
      >
        {shown.map((h, i) => (
          <div
            key={h.path}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === at}
            tabIndex={-1}
            onKeyDown={(e) => e.key === 'Enter' && pick(h.path)}
            onPointerMove={() => setAt(i)}
            onClick={() => pick(h.path)}
            className="cursor-default rounded-md px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground"
          >
            <span className="block truncate">{h.title}</span>
            {h.snippet ? <span className="block truncate text-xs text-muted-foreground">{h.snippet}</span> : null}
          </div>
        ))}
      </div>
      {/* Always there, so screen readers hear it change */}
      <div role="status">
        {open && query.trim() && !results.length ? (
          <p className="absolute inset-x-0 top-full z-50 mt-1 rounded-md border bg-popover px-2 py-6 text-center text-sm text-muted-foreground shadow-md">Nothing matches</p>
        ) : null}
      </div>
    </div>
  )
}
