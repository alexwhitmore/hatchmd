import type { Disposable } from './types.ts'

/**
 * A live list of items that plugins add, such as commands or panels. The app reads it
 * with `all()` and redraws when `subscribe` fires. Each item is tagged with the plugin that added it.
 */
export class Registry<T extends { id: string }> {
  private items = new Map<string, T & { pluginId: string }>()
  private listeners = new Set<() => void>()
  private snapshot: (T & { pluginId: string })[] = []
  /** Goes up by one on every change, handy as a cache key */
  version = 0

  /** Add an item for a plugin. Dispose the result to remove it. */
  add(pluginId: string, item: T): Disposable {
    const key = `${pluginId}:${item.id}`
    this.items.set(key, { ...item, pluginId })
    this.changed()
    return { dispose: () => this.items.delete(key) && this.changed() }
  }
  /** The current items. The same array is returned until something changes. */
  all = (): (T & { pluginId: string })[] => this.snapshot
  /** Call `fn` on every change. Returns a function that stops listening. */
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private changed() {
    this.snapshot = [...this.items.values()]
    this.version++
    for (const fn of this.listeners) fn()
  }
}
