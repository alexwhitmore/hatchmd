import { Button, Dialog, Icon } from '@hatch/app/ui'
import type { PageNode } from '@hatch/wiki-model'
import { useState } from 'react'
import { useSession } from './state.ts'

interface Place {
  /** A collection's folder or a page's path */
  value: string
  label: string
  icon: string | null
  depth: number
  collection: boolean
}

/**
 * Where a page goes: a collection, or inside any page. The page being moved
 * and everything under it aren't offered, since a page can't go inside itself.
 */
export function PlacePicker({ open, title, not, action, onDone }: { open: boolean; title: string; not?: string; action: string; onDone(v: string | null): void }) {
  const { wiki, me, cloud } = useSession()
  const [chosen, setChosen] = useState<string | null>(null)
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    setChosen(null)
  }
  const places: Place[] = []
  if (open) {
    const walk = (nodes: PageNode[], depth: number) => {
      for (const n of nodes) {
        if (n.path === not) continue
        // Only where it can go: a place you can only read in a shared wiki isn't offered
        if (cloud.canWrite(n.path)) places.push({ value: n.path, label: n.title, icon: n.icon, depth, collection: false })
        walk(n.children, depth + 1)
      }
    }
    for (const c of wiki.collections()) {
      if (cloud.canWrite(`${c.folder}/`)) places.push({ value: c.folder, label: c.name, icon: c.icon, depth: 0, collection: true })
      walk(wiki.children(c.folder, me), 1)
    }
  }
  return (
    <Dialog open={open} onClose={() => onDone(null)} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onDone(chosen)
        }}
      >
        <div className="h-dialog-body">
          <div
            className="w-places"
            role="radiogroup"
            tabIndex={-1}
            aria-label="Where it goes"
            onKeyDown={(e) => {
              // Arrows move between places, as in any radio group; one tab stop for the whole list
              const i = places.findIndex((p) => p.value === chosen)
              const to =
                e.key === 'ArrowDown' || e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? places.length - 1 : null
              if (to === null) return
              e.preventDefault()
              const next = places[Math.max(0, Math.min(places.length - 1, to))]
              if (!next) return
              setChosen(next.value)
              e.currentTarget.querySelector<HTMLElement>(`[data-place="${CSS.escape(next.value)}"]`)?.focus()
            }}
          >
            {places.map((p, i) => (
              <button
                key={p.value}
                type="button"
                role="radio"
                data-place={p.value}
                tabIndex={chosen === p.value || (!chosen && i === 0) ? 0 : -1}
                aria-checked={chosen === p.value}
                className="h-tree-row w-place"
                style={{ paddingLeft: 8 + p.depth * 16 }}
                onClick={() => setChosen(p.value)}
                onDoubleClick={() => onDone(p.value)}
              >
                <span className="h-tree-icon" aria-hidden>
                  {p.icon ? <span className="w-emoji">{p.icon}</span> : <Icon name={p.collection ? 'folder' : 'file'} size={16} />}
                </span>
                <span className="h-tree-label">{p.label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="h-dialog-actions">
          <Button onClick={() => onDone(null)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!chosen}>
            {action}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
