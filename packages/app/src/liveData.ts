import { dataKey, type DataSpec, type DataValues, loadData } from '@hatch/blocks'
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
 */

type Entry = DataValues | { failed: number }
const kept = new Map<string, Entry>()
const loading = new Set<string>()
const waiting = new Map<string, { url: string; spec: DataSpec }>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | undefined
let reads: number[] = []

/** Wait this long after the last new address before reading */
const SETTLE = 700
/** At most this many reads a minute */
const PER_MINUTE = 10

function readWaiting() {
  timer = undefined
  const now = Date.now()
  reads = reads.filter((t) => now - t < 60_000)
  for (const [key, { url, spec }] of waiting) {
    if (reads.length >= PER_MINUTE) break
    waiting.delete(key)
    loading.add(key)
    reads.push(now)
    void loadData(url, spec).then((values) => {
      loading.delete(key)
      // Moved to the end, so the oldest are let go first
      kept.delete(key)
      kept.set(key, values ? { values, at: Date.now() } : { failed: Date.now() })
      if (kept.size > 200) kept.delete(kept.keys().next().value!)
      for (const f of listeners) f()
    })
  }
  if (waiting.size) timer = setTimeout(readWaiting, 60_000 - (now - reads[0]!))
}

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
  const fresh = hit && ('at' in hit ? now - hit.at < spec.every : now - hit.failed < 60_000)
  if (!fresh && !loading.has(key) && !waiting.has(key)) {
    // Only the latest address typed waits to be read: the ones it grew from (or was cut back from) were on the way there
    for (const [k, w] of waiting) if (w.url !== url && (url.startsWith(w.url) || w.url.startsWith(url))) waiting.delete(k)
    waiting.set(key, { url, spec })
    clearTimeout(timer)
    timer = setTimeout(readWaiting, SETTLE)
  }
  if (!hit) return undefined
  return 'at' in hit ? hit : null
}
