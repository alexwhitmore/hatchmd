/** Where the window opens, and how big. Plain arithmetic, so it can be tested without a screen */
export interface Bounds {
  width: number
  height: number
  x?: number
  y?: number
}
export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** The smallest the window gets: a note and its toolbar still fit */
export const MIN_WIDTH = 520
export const MIN_HEIGHT = 420

/** The first time: room for the sidebar, a note and the side panel, with some desktop left around it */
function firstBounds(area: Area): Bounds {
  return { width: Math.max(MIN_WIDTH, Math.min(1320, Math.round(area.width * 0.94))), height: Math.max(MIN_HEIGHT, Math.min(880, Math.round(area.height * 0.94))) }
}

/** The bounds to open with: the saved ones, kept to the minimum size and pulled back onto a screen that is still connected */
export function openingBounds(saved: Bounds | undefined, areas: readonly Area[], primary: Area): Bounds {
  if (!saved || !Number.isFinite(saved.width) || !Number.isFinite(saved.height)) return firstBounds(primary)
  const size = (area: Area) => ({
    width: Math.round(Math.min(area.width, Math.max(MIN_WIDTH, saved.width))),
    height: Math.round(Math.min(area.height, Math.max(MIN_HEIGHT, saved.height))),
  })
  const { x, y } = saved
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return size(primary)
  // The screen most of the window was on. None: that screen is gone, so it opens centered on the main one
  let home: Area | undefined
  let most = 0
  for (const a of areas) {
    const w = Math.min(x + saved.width, a.x + a.width) - Math.max(x, a.x)
    const h = Math.min(y + saved.height, a.y + a.height) - Math.max(y, a.y)
    if (w > 0 && h > 0 && w * h > most) {
      most = w * h
      home = a
    }
  }
  if (!home) return size(primary)
  const s = size(home)
  return {
    ...s,
    x: Math.round(Math.min(Math.max(x, home.x), home.x + home.width - s.width)),
    y: Math.round(Math.min(Math.max(y, home.y), home.y + home.height - s.height)),
  }
}
