/**
 * When the person saved a note on this device, for the attention map. One
 * time per note per ten minutes of saving, the last 45 days, kept in this
 * device's settings and never in the vault. Nothing is kept while the map is off.
 */

export interface SettingsLike {
  get<T>(key: string, fallback: T): T
  set(key: string, value: unknown): void
}

/** At most one time per note this often */
const EVERY = 10 * 60_000
const KEEP = 45 * 86_400_000
/** Times kept in all, newest win */
const MAX = 4000

export class OwnEdits {
  enabled = false
  private cache: { scope: string; times: Record<string, number[]> } | null = null
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly settings: () => SettingsLike,
    private readonly scope: () => string,
  ) {}

  private key = (scope: string) => `attention:mine:${scope}`

  private load(): Record<string, number[]> {
    const scope = this.scope()
    if (this.cache?.scope !== scope) {
      const raw = this.settings().get<unknown>(this.key(scope), {})
      const times: Record<string, number[]> = {}
      if (raw && typeof raw === 'object' && !Array.isArray(raw))
        for (const [p, list] of Object.entries(raw as Record<string, unknown>)) if (Array.isArray(list)) times[p] = list.filter((t): t is number => typeof t === 'number')
      this.cache = { scope, times }
    }
    return this.cache.times
  }

  /** The person's typing in this note was saved */
  saved(path: string, now = Date.now()) {
    if (!this.enabled || !/\.md$/i.test(path)) return
    const times = this.load()
    const list = times[path] ?? (times[path] = [])
    if (list.length && now - list[list.length - 1]! < EVERY) return
    list.push(now)
    this.later()
  }

  /** A note moved: its times go with it */
  moved(from: string, to: string) {
    const times = this.load()
    const prefix = `${from}/`
    let changed = false
    for (const p of Object.keys(times)) {
      const next = p === from ? to : p.startsWith(prefix) ? to + p.slice(from.length) : null
      if (next === null) continue
      times[next] = [...(times[next] ?? []), ...times[p]!].sort((a, b) => a - b)
      delete times[p]
      changed = true
    }
    if (changed) this.later()
  }

  /** Every saved time, by note */
  all(): { path: string; at: number }[] {
    return Object.entries(this.load()).flatMap(([path, list]) => list.map((at) => ({ path, at })))
  }

  private later() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.save()
    }, 2000)
  }

  /** Written now, old times dropped */
  save(now = Date.now()) {
    if (!this.cache) return
    const { scope, times } = this.cache
    const all = Object.entries(times)
      .flatMap(([p, list]) => list.filter((t) => now - t < KEEP).map((t) => [p, t] as const))
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX)
    const kept: Record<string, number[]> = {}
    for (const [p, t] of all) (kept[p] ??= []).unshift(t)
    this.cache = { scope, times: kept }
    this.settings().set(this.key(scope), kept)
  }
}
