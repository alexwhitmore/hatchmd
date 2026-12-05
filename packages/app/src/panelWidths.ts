// How wide the sidebar and the right panel are, kept on this device

export interface Side {
  /** The CSS variable that holds the width */
  cssVar: '--h-sidebar-width' | '--h-panel-width'
  /** Where it's kept on this device */
  key: string
  label: string
  min: number
  max: number
  initial: number
  /** Which way dragging right moves the width: the sidebar grows, the right panel shrinks */
  dir: 1 | -1
  /** A row that must always fit whole (the panel's tabs): the side never gets narrower than it */
  fit?: string
}

export const SIDEBAR_SIZE: Side = { cssVar: '--h-sidebar-width', key: 'sidebarWidth', label: 'Resize sidebar', min: 200, max: 420, initial: 248, dir: 1, fit: '.h-sidebar-top' }
export const PANEL_SIZE: Side = { cssVar: '--h-panel-width', key: 'panelWidth', label: 'Resize panel', min: 240, max: 520, initial: 280, dir: -1, fit: '.h-rightpanel-head' }

export const clamp = (side: Side, w: number, min = side.min) => Math.round(Math.min(side.max, Math.max(min, w)))

/** The narrowest the side can be now: its minimum, or wider when its `fit` row needs more */
export function floorOf(side: Side): number {
  const row = side.fit ? document.querySelector<HTMLElement>(side.fit) : null
  if (!row) return side.min
  // The row's own width when nothing in it has to shrink, and the side's border
  const before = row.style.width
  row.style.width = 'max-content'
  const natural = row.offsetWidth
  row.style.width = before
  const parent = row.parentElement
  const border = parent ? parent.offsetWidth - parent.clientWidth : 0
  return Math.min(side.max, Math.max(side.min, Math.ceil(natural + border)))
}
export const apply = (side: Side, w: number) => document.body.style.setProperty(side.cssVar, `${w}px`)

/** Put back the widths saved on this device, before the first paint */
export function restoreWidths(get: <T>(key: string, fallback: T) => T) {
  if (typeof document === 'undefined' || !document.body) return
  for (const side of [SIDEBAR_SIZE, PANEL_SIZE]) {
    const w = get<number | null>(side.key, null)
    if (typeof w === 'number') apply(side, clamp(side, w))
  }
}
