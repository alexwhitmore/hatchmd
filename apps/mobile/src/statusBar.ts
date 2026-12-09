/** Capacitor's names. DARK means light icons on a dark page. */
type BarStyleName = 'DARK' | 'LIGHT'

export interface StatusBarApi {
  setStyle(style: BarStyleName): void
  setBackgroundColor?(color: string): void
}

function channel(n: string): string | null {
  const v = Number(n)
  if (!Number.isInteger(v) || v < 0 || v > 255) return null
  return v.toString(16).padStart(2, '0')
}

/** #RGB, #RRGGBB, rgb() or rgba() as #RRGGBB. Null when the native bar cannot use the string. */
function colorToHex(color: string): string | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  const h = hex?.[1]
  if (h) {
    const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h
    return `#${full.toLowerCase()}`
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.exec(color.trim())
  if (!rgb) return null
  let out = '#'
  for (let i = 1; i <= 3; i++) {
    const part = channel(rgb[i] ?? '')
    if (!part) return null
    out += part
  }
  return out
}

/**
 * Icon style always follows the theme. A background is sent only when it parses,
 * so a bad string never reaches the native bar. `fallback` is the theme-color meta.
 */
export function syncStatusBar(appearance: string | undefined, background: string, api: StatusBarApi, fallback = ''): string | null {
  api.setStyle(appearance === 'dark' ? 'DARK' : 'LIGHT')
  const color = colorToHex(background) ?? colorToHex(fallback)
  if (color) api.setBackgroundColor?.(color)
  return color
}

/** Keep the native status bar on the page background as the theme changes. */
export function watchStatusBar(doc: Document, api: StatusBarApi & { setOverlay(): void }): void {
  const sync = () => {
    const specified = doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue('--h-bg') ?? ''
    const meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const color = syncStatusBar(doc.documentElement.dataset.appearance, specified, api, meta?.content ?? '')
    if (meta && color && meta.content !== color) meta.content = color
  }
  new MutationObserver(sync).observe(doc.documentElement, { attributes: true, attributeFilter: ['data-appearance', 'style'] })
  api.setOverlay()
  sync()
}
