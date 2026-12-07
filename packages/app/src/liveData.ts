import { dataKey, type DataProblem, type DataSpec, type DataValues, loadData, SOURCE_PREFIX } from '@hatch/blocks'
import type { EditorOptions } from '@hatch/editor'

/*
 * Values for components with live data in notes (`data:` in a component's
 * file, see docs/components.md). Read from this device, without cookies or a
 * referrer, and kept in memory until they're due again, for every note and
 * window of this app. Keys (`data.token`) are never sent from the app.
 *
 * Typing an address in a block (repo: v, vi, vit...) asks for a new one on every
 * key, so an address is read only once it has stayed the same for a moment, and
 * at most a few a minute.
 *
 * A plugin's source (`data: { source: fleet/hosts }`, a `source:` address) is
 * read by the plugin host instead (setSourceReader), not fetched. Its values are
 * read again every `every` while a block that shows them is drawn and the window
 * is in view, and are let go when the vault or its plugins change.
 */

type Entry = DataValues | { failed: number; problem?: string }
/** Reads a plugin's source: its answer picked for the block, or why there's none. Set by the store once plugins run */
type SourceReader = (address: string, spec: DataSpec) => Promise<{ values: DataValues['values'] } | DataProblem>
let readSource: SourceReader | null = null
/** A source that failed is tried again after this long (an address, after a minute) */
const SOURCE_RETRY = 10_000
const kept = new Map<string, Entry>()
/** What's being read, with the generation it was asked in */
const loading = new Map<string, number>()
const waiting = new Map<string, { url: string; spec: DataSpec }>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let reads: number[] = []

/** Wait this long after the last new address before reading */
const SETTLE = 700
/** Sources may be read more often: the plugin host keeps its own limit */
const SOURCE_SETTLE = 150
/** At most this many reads a minute */
const PER_MINUTE = 10

/** Keep what arrived, as the newest, and redraw */
function arrived(key: string, entry: Entry) {
  loading.delete(key)
  // Moved to the end, so the oldest are let go first
  kept.delete(key)
  kept.set(key, entry)
  if (kept.size > 200) kept.delete(kept.keys().next().value!)
  for (const f of listeners) f()
}

/** Bumped when sources are let go, so an answer that was on its way when they were is dropped */
let generation = 0
const pollTimers = new Map<string, ReturnType<typeof setTimeout>>()

function startSource(key: string, url: string, spec: DataSpec) {
  const reader = readSource
  if (!reader) return
  const gen = generation
  loading.set(key, gen)
  // An answer from before sources were let go only clears its own mark, never a newer read's
  const drop = () => loading.get(key) === gen && loading.delete(key)
  void reader(url, spec)
    .catch((e: unknown): DataProblem => ({ problem: e instanceof Error ? e.message : String(e) }))
    .then((got) => {
      if (gen === generation) settled(key, spec, got)
      else drop()
    })
}

/** A source's answer arrived: keep it, and redraw when it's due again */
function settled(key: string, spec: DataSpec, got: { values: DataValues['values'] } | DataProblem) {
  arrived(key, 'values' in got ? { values: got.values, at: Date.now() } : { failed: Date.now(), problem: got.problem })
  // Due again: redraw then, which reads it again if a block still shows it
  clearTimeout(pollTimers.get(key))
  pollTimers.set(
    key,
    setTimeout(
      () => {
        pollTimers.delete(key)
        for (const f of listeners) f()
      },
      'values' in got ? spec.every : SOURCE_RETRY,
    ),
  )
}

function readWaiting() {
  timer = undefined
  const now = Date.now()
  reads = reads.filter((t) => now - t < 60_000)
  for (const [key, { url, spec }] of waiting) {
    if (spec.source) {
      waiting.delete(key)
      startSource(key, url, spec)
      continue
    }
    if (reads.length >= PER_MINUTE) continue
    waiting.delete(key)
    loading.set(key, generation)
    reads.push(now)
    void loadData(url, spec).then((values) => arrived(key, values ? { values, at: Date.now() } : { failed: Date.now() }))
  }
  if (waiting.size) timer = setTimeout(readWaiting, 60_000 - (now - reads[0]!))
}

/** The plugin host reads sources from here on. Null while there is none */
export function setSourceReader(reader: SourceReader | null) {
  readSource = reader
  forgetSources()
}

/** Let go of every source's values (another vault, a plugin turned on or off) and redraw, which reads them again */
export function forgetSources() {
  generation++
  for (const key of [...kept.keys()]) if (key.startsWith(SOURCE_PREFIX)) kept.delete(key)
  for (const key of [...loading.keys()]) if (key.startsWith(SOURCE_PREFIX)) loading.delete(key)
  for (const key of [...waiting.keys()]) if (key.startsWith(SOURCE_PREFIX)) waiting.delete(key)
  for (const t of pollTimers.values()) clearTimeout(t)
  pollTimers.clear()
  for (const f of listeners) f()
}

/**
 * One plugin's sources are due again (after one of its actions, or `ctx.data.refresh`):
 * their values stay on screen until the new ones arrive, and other plugins' are untouched
 */
export function refreshSources(pluginId: string) {
  const prefix = `${SOURCE_PREFIX}${pluginId}/`
  let any = false
  for (const [key, e] of kept)
    if (key.startsWith(prefix)) {
      // A value stays until the new one arrives; a failure is simply tried again
      if ('at' in e) kept.set(key, { ...e, at: 0 })
      else kept.delete(key)
      any = true
    }
  if (any) for (const f of listeners) f()
}

// Nothing is read while the window is out of view. Coming back redraws, which reads what's due
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => !document.hidden && listeners.forEach((f) => f()))

/** Calls `f` when values arrive, to redraw. Returns a function that stops it */
export function onLiveData(f: () => void): () => void {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/** The values for an address: undefined while they load, null when the source failed. Redraw with onLiveData */
export const liveData: NonNullable<EditorOptions['liveData']> = (url, spec) => {
  const key = dataKey(url, spec)
  const hit = kept.get(key)
  const now = Date.now()
  const fresh = hit && ('at' in hit ? now - hit.at < spec.every : now - hit.failed < (spec.source ? SOURCE_RETRY : 60_000))
  const hidden = spec.source && typeof document !== 'undefined' && document.hidden
  if (!fresh && !hidden && !loading.has(key) && !waiting.has(key)) {
    // Only the latest address typed waits to be read: the ones it grew from (or was cut back from) were on the way there
    // (Not sources: two blocks on one note may read addresses that start the same)
    if (!spec.source) for (const [k, w] of waiting) if (!w.spec.source && w.url !== url && (url.startsWith(w.url) || w.url.startsWith(url))) waiting.delete(k)
    waiting.set(key, { url, spec })
    clearTimeout(timer)
    timer = setTimeout(readWaiting, spec.source ? SOURCE_SETTLE : SETTLE)
  }
  if (!hit) return undefined
  return 'at' in hit ? hit : hit.problem ? { problem: hit.problem } : null
}
