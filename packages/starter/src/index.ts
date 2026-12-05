// The starter vault, shared by the web demo and first launch on mobile.
const text = import.meta.glob<string>('../../../fixtures/demo-vault/**/*.{md,canvas}', { query: '?raw', import: 'default', eager: true })
// Example community plugin and theme (dot folders need an explicit pattern)
const config = import.meta.glob<string>('../../../fixtures/demo-vault/.hatch/**/*.{json,js}', { query: '?raw', import: 'default', eager: true })
const binary = import.meta.glob<string>('../../../fixtures/demo-vault/**/*.{png,jpg,jpeg,gif,webp,svg}', { query: '?url', import: 'default', eager: true })

const rel = (p: string) => p.slice(p.indexOf('demo-vault/') + 'demo-vault/'.length)

export async function loadStarterVault(): Promise<Record<string, string | Uint8Array>> {
  const out: Record<string, string | Uint8Array> = {}
  for (const [p, t] of Object.entries(text)) out[rel(p)] = t
  for (const [p, t] of Object.entries(config)) out[rel(p)] = t
  await Promise.all(
    Object.entries(binary).map(async ([p, url]) => {
      out[rel(p)] = new Uint8Array(await (await fetch(url)).arrayBuffer())
    }),
  )
  return out
}

// A fuller vault to show Hatch to someone: work notes with child pages, a journal, a
// collection, a canvas. Only builds that ask for it (VITE_HATCH_STARTER=showcase) fetch it
const showcase = import.meta.glob<string>('../../../fixtures/showcase-vault/**/*.{md,canvas,base,csv}', { query: '?raw', import: 'default' })

/**
 * A big CSV for the showcase, made on the device rather than shipped: a
 * quarter of a million rows of trail counter readings, to show the grid
 * opening and scrolling a file that size. The same every time.
 */
export function sensorLog(rows = 250_000): string {
  const trails = ['Bear Creek', 'Mesa Loop', 'Flatirons Vista', 'Chautauqua', 'Royal Arch', 'Walker Ranch', 'Mount Sanitas', 'Eldorado Canyon']
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const start = Date.UTC(2026, 0, 1)
  const out = ['Time,Trail,Counter,Hikers,Bikes,Dogs,Temp °F,Battery %']
  for (let i = 0; i < rows; i++) {
    const t = new Date(start + i * 120_000).toISOString().slice(0, 16).replace('T', ' ')
    const trail = i % trails.length
    const hour = Number(t.slice(11, 13))
    const busy = hour >= 7 && hour <= 18 ? 1 : 0.1
    out.push(
      `${t},${trails[trail]},C-${100 + trail},${Math.round(rand() * 30 * busy)},${Math.round(rand() * 8 * busy)},${Math.round(rand() * 6 * busy)},${(38 + rand() * 50).toFixed(1)},${Math.max(5, 100 - Math.floor(i / 2600))}`,
    )
  }
  return `${out.join('\n')}\n`
}

/** The starter vault this build asks for: the usual one, or the showcase */
export async function loadStarter(which: string | undefined): Promise<Record<string, string | Uint8Array>> {
  if (which !== 'showcase') return loadStarterVault()
  const entries = await Promise.all(Object.entries(showcase).map(async ([p, load]) => [p.slice(p.indexOf('showcase-vault/') + 'showcase-vault/'.length), await load()] as const))
  return { ...Object.fromEntries(entries), 'Data/Trail sensor log.csv': sensorLog() }
}
