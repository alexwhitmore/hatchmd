import { sitesCode, useDeferred } from '../deferred.ts'
import { useAppState } from '../store.ts'
import { useState } from 'react'
import { Icon } from './Icon.tsx'
import { Popover } from './ui.tsx'

/** The Sites button. Its panel (Sites.tsx, with the hosted site client behind it) loads after the app is on screen */
export function SitesButton() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const sites = useDeferred(sitesCode, !!anchor)
  // Publishing is turned off (Settings, Features)
  if (!useAppState((s) => s.features.publish)) return null
  return (
    <>
      <button type="button" className="h-icon-btn h-sites-btn" aria-label="Sites" aria-haspopup="dialog" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <Icon name="cards" />
      </button>
      {anchor && (
        <Popover anchor={anchor} label="Sites" onClose={() => setAnchor(null)} className="h-sites">
          {sites && <sites.SitesPanel close={() => setAnchor(null)} />}
        </Popover>
      )}
    </>
  )
}
