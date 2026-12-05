import type { Team } from '@hatch/team-model'
import type { Vault } from '@hatch/vault'
import { useSyncExternalStore } from 'react'
import { useHatch } from './provider.tsx'

/** One counter per workspace, bumped on every change, shared by every component that reads it */
const counters = new WeakMap<Team, { n: number; listeners: Set<() => void>; off: (() => void) | null }>()

function counter(team: Team) {
  let c = counters.get(team)
  if (!c) {
    c = { n: 0, listeners: new Set(), off: null }
    counters.set(team, c)
  }
  return c
}

function subscribe(team: Team, fn: () => void): () => void {
  const c = counter(team)
  c.listeners.add(fn)
  // One listener for all of them, there while anyone is. Through Team, so its cached reads are fresh by the time we're told
  c.off ??= team.onChange(() => {
    c.n++
    for (const l of c.listeners) l()
  })
  return () => {
    c.listeners.delete(fn)
    if (!c.listeners.size) {
      c.off?.()
      c.off = null
    }
  }
}

/**
 * A number that goes up whenever the vault changes, by anyone: this app,
 * sync, or an agent writing files. Read it to draw again on every change.
 * Prefer `useVaultValue` when a component only needs part of the vault.
 */
export function useVaultVersion(): number {
  const { team } = useHatch()
  return useSyncExternalStore(
    (fn) => subscribe(team, fn),
    () => counter(team).n,
    () => 0,
  )
}

/**
 * A value read from the vault, drawn again only when it changes. `read` must
 * return the same object while nothing it reads changed (Team's reads are
 * cached that way), or work out a primitive.
 *
 *   const tasks = useVaultValue((vault, team) => team.tasks())
 */
export function useVaultValue<T>(read: (vault: Vault, team: Team) => T): T {
  const { vault, team } = useHatch()
  return useSyncExternalStore(
    (fn) => subscribe(team, fn),
    () => read(vault, team),
    () => read(vault, team),
  )
}
