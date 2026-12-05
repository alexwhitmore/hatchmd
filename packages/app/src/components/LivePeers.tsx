import type { LiveView } from '@hatch/live'
import type { CSSProperties } from 'react'

/**
 * The people editing a note with you, above it: up to four initials in their
 * cursor colors, and "Reconnecting" while the connection is down. Screen
 * readers hear people come and go.
 */
export function LivePeerList({ view }: { view: LiveView | null }) {
  const others = view ? view.peers.filter((p) => !p.you) : []
  const names = others.map((p) => p.name).join(', ')
  const said = names ? `Editing with ${names}` : ''
  return (
    <>
      <span className="h-visually-hidden" role="status">
        {said}
      </span>
      {others.length > 0 && (
        <div className="h-live" data-tip={view!.state === 'offline' ? 'Reconnecting. Your edits are kept' : `Editing with ${names}`}>
          <ul className="h-live-peers" aria-label={`Editing with ${names}`}>
            {others.slice(0, 4).map((p) => (
              <li key={p.id} className="h-live-peer" style={{ '--h-peer': p.color } as CSSProperties} data-tip={p.name}>
                <span aria-hidden="true">{initials(p.name)}</span>
                <span className="h-visually-hidden">{p.name}</span>
              </li>
            ))}
            {others.length > 4 && (
              <li className="h-live-peer h-live-more">
                <span aria-hidden="true">+{others.length - 4}</span>
                <span className="h-visually-hidden">and {others.length - 4} more</span>
              </li>
            )}
          </ul>
          {view!.state === 'offline' && <span className="h-live-state">Reconnecting</span>}
        </div>
      )}
    </>
  )
}

const initials = (name: string) =>
  name
    // "Alex (Mac browser)": the person, not the device
    .replace(/\s*\([^)]*\)\s*$/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0]!.toUpperCase())
    .join('') || '?'
