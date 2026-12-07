import { parseSource, SOURCE_PREFIX } from '@hatch/blocks'
import { Registry } from './registry.ts'
import type { DataAction, DataApi, DataParams, DataSource, Disposable, Json, LocalApi, LocalResponse, LocalResult, PluginManifest } from './types.ts'

/*
 * Data sources and actions from plugins (`ctx.data`), and this computer's
 * commands and keys (`ctx.local`). Plan and review: docs/plans/data-sources.md.
 *
 * Sources answer JSON that components pick values out of, the same way they do from a
 * web address (packages/blocks/src/liveData.ts). The app asks for one by its filled
 * address (`source:fleet/hosts?tag=ci`) while a block that shows it is drawn.
 */

/** A source's answer, 128 KB of JSON at most, and how long it may take */
export const SOURCE_LIMITS = { bytes: 128 * 1024, timeout: 20_000 }
/** Source reads a minute for the whole app, and the burst allowed */
const READS = [60, 20] as const
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/** What the app gets back for a source's address: the answer, or why there's none */
export type SourceAnswer = { json: Json } | { problem: string }

/** What the app brings: this computer (desktop) and reading again. Without `local`, `ctx.local` is there but unavailable */
export interface DataBindings {
  /** The desktop app's main process runs these. It checks every call against the manifest on disk */
  local?: {
    run(pluginId: string, command: string, args: Record<string, string>): Promise<LocalResult>
    fetch(pluginId: string, url: string, o: { secret?: string; method?: string; body?: string; headers?: Record<string, string> }): Promise<LocalResponse>
    hasSecret(pluginId: string, name: string): Promise<boolean>
  }
  /** A plugin's sources should be read again now */
  refresh?(pluginId: string): void
}

/** The plugin's name for messages: its manifest name, or its id */
type Names = (pluginId: string) => { name: string; installed: boolean }

/** Fill {param} in an action's confirm text, so the person sees what it will act on */
export const fillConfirm = (text: string, params: DataParams) => text.replace(/\{([\w.-]{1,40})\}/g, (all, k: string) => (Object.hasOwn(params, k) ? params[k]! : all)).slice(0, 300)

/**
 * Plugins' sources and actions, kept by the plugin host (`host.data`). The app reads a
 * source with `read` and runs an action's button with `action`
 */
export class DataHub {
  readonly sources = new Registry<DataSource & { id: string }>()
  readonly actions = new Registry<DataAction & { id: string }>()
  private bucket = { tokens: READS[1] as number, at: Date.now() }

  constructor(
    private b: DataBindings,
    private names: Names,
  ) {}

  /**
   * Read a source by its filled address. `owner`: the plugin whose component asks, if a
   * plugin brought it. Sources that aren't public answer only their own plugin's components
   */
  async read(address: string, owner?: string): Promise<SourceAnswer> {
    const a = parseSource(address)
    if (!a) return { problem: "That isn't a source address, like fleet/hosts" }
    const src = this.sources.all().find((s) => s.pluginId === a.plugin && s.name === a.name)
    const { name, installed } = this.names(a.plugin)
    if (!src) return { problem: installed ? `Turn on the ${name} plugin to see this` : `No plugin named "${a.plugin}" is in this vault` }
    if (!src.public && owner !== a.plugin) return { problem: `${a.plugin}/${a.name} belongs to the ${name} plugin's own components` }
    if (!this.spend()) return { problem: 'Too many sources are being read. This one is read again shortly' }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const json = await Promise.race([
        Promise.resolve(src.read({ ...a.params })),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('took longer than 20 seconds')), SOURCE_LIMITS.timeout)
        }),
      ])
      const text = JSON.stringify(json ?? null)
      if (text.length > SOURCE_LIMITS.bytes) return { problem: `${name}: the answer is bigger than 128 KB` }
      return { json: JSON.parse(text) as Json }
    } catch (e) {
      return { problem: `${name}: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}` }
    } finally {
      clearTimeout(timer)
    }
  }

  /** An action by its filled address, ready to confirm and run, or why it can't */
  action(address: string): { pluginId: string; pluginName: string; title: string; confirm: string | null; params: DataParams; run(): Promise<void> } | { problem: string } {
    // A button carries it as written in the template (fleet/snooze?host=a), a source address has the prefix
    const a = parseSource(address.startsWith(SOURCE_PREFIX) ? address : SOURCE_PREFIX + address)
    if (!a) return { problem: "That isn't an action, like fleet/snooze" }
    const act = this.actions.all().find((x) => x.pluginId === a.plugin && x.name === a.name)
    const { name, installed } = this.names(a.plugin)
    if (!act) return { problem: installed ? `Turn on the ${name} plugin to use this` : `No plugin named "${a.plugin}" is in this vault` }
    return {
      pluginId: a.plugin,
      pluginName: name,
      title: act.title,
      confirm: act.confirm ? fillConfirm(act.confirm, a.params) : null,
      params: a.params,
      run: async () => {
        await act.run({ ...a.params })
        this.b.refresh?.(a.plugin)
      },
    }
  }

  private readonly refreshed = new Map<string, number>()

  private spend(): boolean {
    const now = Date.now()
    this.bucket.tokens = Math.min(READS[1], this.bucket.tokens + ((now - this.bucket.at) / 60_000) * READS[0])
    this.bucket.at = now
    if (this.bucket.tokens < 1) return false
    this.bucket.tokens--
    return true
  }

  /** `ctx.data` for one plugin */
  contextFor(m: PluginManifest, track: (d: Disposable) => Disposable): DataApi {
    return {
      addSource: (s) => {
        if (!NAME.test(String(s?.name))) throw new Error(`Source names are lowercase letters, numbers and dashes, not "${String(s?.name)}"`)
        if (typeof s.read !== 'function') throw new Error(`The source "${s.name}" needs a read function`)
        return track(this.sources.add(m.id, { ...s, id: s.name }))
      },
      addAction: (a) => {
        if (!NAME.test(String(a?.name))) throw new Error(`Action names are lowercase letters, numbers and dashes, not "${String(a?.name)}"`)
        if (typeof a.run !== 'function') throw new Error(`The action "${a.name}" needs a run function`)
        return track(this.actions.add(m.id, { ...a, id: a.name, title: String(a.title ?? a.name).slice(0, 120), ...(a.confirm ? { confirm: String(a.confirm).slice(0, 300) } : {}) }))
      },
      refresh: () => {
        // Once a second at most, so a plugin calling it in a loop can't keep its sources reading
        const now = Date.now()
        if (now - (this.refreshed.get(m.id) ?? 0) < 1000) return
        this.refreshed.set(m.id, now)
        this.b.refresh?.(m.id)
      },
    }
  }

  /** `ctx.local` for one plugin: calls go to the desktop's main process, which checks them against the manifest on disk */
  localFor(m: PluginManifest): LocalApi {
    const l = this.b.local
    const off = () => Promise.reject(new Error('This runs in the Hatch desktop app only'))
    const args = (raw: Record<string, string | number> | undefined) => Object.fromEntries(Object.entries(raw ?? {}).map(([k, v]) => [String(k), String(v)]))
    return {
      available: !!l,
      run: (command, a) => (l ? l.run(m.id, String(command), args(a)) : off()),
      fetch: (url, o) => (l ? l.fetch(m.id, String(url), { ...o }) : off()),
      hasSecret: (name) => (l ? l.hasSecret(m.id, String(name)) : Promise.resolve(false)),
    }
  }
}
