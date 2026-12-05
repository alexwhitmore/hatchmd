import { createContext, createElement, type ReactNode, useCallback, useContext, useMemo, useSyncExternalStore } from 'react'
import { formatQuery } from './address.ts'
import type { AnyParser, ValueOf, WriteOptions } from './parsers.ts'
import { defineUrlState, fromRaw, type Patch, type Schema, type UrlState, type Values } from './state.ts'

const Ctx = createContext<UrlState | null>(null)

/** Gives the hooks below their URL state. The app makes one for its shell (see `createUrlState`) */
export function UrlStateProvider({ value, children }: { value: UrlState; children?: ReactNode }) {
  return createElement(Ctx.Provider, { value }, children)
}

function useUrlState(): UrlState {
  const s = useContext(Ctx)
  if (!s) throw new Error('useQueryState needs a <UrlStateProvider> above it')
  return s
}

/**
 * One key of the address as typed state, like useState:
 *
 *   const [tab, setTab] = useQueryState('tab', parseAsStringLiteral(['all', 'mine']).withDefault('all'))
 *   void setTab('mine', { history: 'push' })
 *
 * Re-renders only when this key's raw value changes.
 */
export function useQueryState<P extends AnyParser>(key: string, parser: P) {
  const url = useUrlState()
  const raw = useSyncExternalStore(
    url.subscribe,
    () => url.raw(key),
    () => url.raw(key),
  )
  // Parse once per raw value, so objects and arrays keep their identity between renders.
  // Declare parsers outside the component, or they're new every render
  const value = useMemo(() => fromRaw(raw, parser), [raw, parser])
  const set = useCallback(
    (next: ValueOf<P> | null | ((prev: ValueOf<P>) => ValueOf<P> | null), options?: WriteOptions) => url.set(key, parser as AnyParser<ValueOf<P>>, next as never, options),
    [url, key, parser],
  )
  return [value, set] as const
}

/** Several keys at once, declared as a schema. One update writes them together, as one history entry */
export function useQueryStates<S extends Schema>(schema: S) {
  const url = useUrlState()
  const def = useMemo(() => defineUrlState(schema), [schema])
  // Only this schema's keys, so other keys changing don't re-render
  const snapshot = () =>
    formatQuery(
      def.keys.flatMap((k) => {
        const v = url.raw(k)
        return v === null ? [] : [[k, v] as const]
      }),
    )
  const raw = useSyncExternalStore(url.subscribe, snapshot, snapshot)
  const values = useMemo((): Values<S> => def.read(raw), [raw, def])
  const set = useCallback((patch: Patch<S>, options?: WriteOptions) => url.setAll(schema, patch, options), [url, schema])
  return [values, set] as const
}
