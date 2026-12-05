import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Store } from './store.ts'
import type { AppState } from './store/state.ts'

// On its own, so a panel the store registers can read the store without importing store.ts back

export const StoreContext = createContext<Store | null>(null)

export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('StoreContext missing')
  return s
}

export function useAppState<T>(select: (s: AppState) => T): T {
  const store = useStore()
  return useSyncExternalStore(store.subscribe, () => select(store.get()))
}

/** Subscribe to any { subscribe, all/list } source, e.g. plugin registries. */
export function useExternal<T>(src: { subscribe: (fn: () => void) => () => void }, read: () => T): T {
  return useSyncExternalStore(src.subscribe, read)
}
