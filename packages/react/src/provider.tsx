import { Team } from '@hatch/team-model'
import { oneAtATime, type Vault } from '@hatch/vault'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { type Hint, LiveHub, type LiveTransport, tabsTransport } from './live.ts'

export interface LiveOptions {
  /**
   * Opens a pipe to the others for a key. Defaults to this device's other
   * tabs. Pass a server room to reach other people.
   */
  connect?(key: string): LiveTransport
  /**
   * Someone said they changed files: read the disk again. Defaults to
   * `vault.syncFromDisk()`. Calls never overlap: one runs, and at most one
   * more waits for everyone who asked meanwhile. An app that already reads
   * the disk on a timer passes its own, so its reads and these take turns.
   */
  refresh?(): Promise<unknown>
}

export interface HatchProviderProps {
  vault: Vault
  /** The workspace over the vault. Made from the vault when left out */
  team?: Team
  /** Who is using this device, by the name the team knows them by. Posts and new tasks go out under it */
  me?: string
  /** How hints reach others: tabs on this device unless you say otherwise. `false` keeps everything local */
  live?: LiveOptions | false
  /**
   * Which vault this is, for live hints: tabs with the same scope hear each other. The vault's name unless you
   * say; pass something more exact (a folder's location) when two vaults could share a name
   */
  scope?: string
  children?: ReactNode
}

export interface Hatch {
  vault: Vault
  team: Team
  me: string
  /** Null when live is off */
  hub: LiveHub | null
  /** Read the disk again, one read at a time */
  refresh(): Promise<unknown>
  /** Keeps hubs for one vault apart from another's */
  scope: string
}

const HatchContext = createContext<Hatch | null>(null)

/**
 * Puts a vault in reach of the hooks below it. Everything else is optional:
 *
 *   <HatchProvider vault={vault} me="Alex">
 *     <MyBoard />
 *   </HatchProvider>
 */
export function HatchProvider({ vault, team, me = '', live, scope, children }: HatchProviderProps) {
  const theTeam = useMemo(() => team ?? new Team(vault), [team, vault])
  const on = live !== false
  // Read through refs, so an inline `live={{ ... }}` doesn't close and reopen every room on each render
  const opts = useRef(live || undefined)
  const meNow = useRef(me)
  useEffect(() => {
    opts.current = live || undefined
    meNow.current = me
  })
  const hub = useMemo(() => (on ? new LiveHub((key) => (opts.current?.connect ?? tabsTransport)(key)) : null), [on])
  // Reads of the disk that someone else's change asked for. While one runs, what it finds is theirs, not ours to pass on
  const reading = useRef(0)
  const refresh = useMemo(() => {
    const own = oneAtATime(() => vault.syncFromDisk())
    return oneAtATime(async () => {
      reading.current++
      try {
        await (opts.current?.refresh ?? own)()
      } finally {
        reading.current--
      }
    })
  }, [vault])
  const where = scope ?? vault.name
  const value = useMemo<Hatch>(() => ({ vault, team: theTeam, me, hub, refresh, scope: where }), [vault, theTeam, me, hub, refresh, where])
  // Every change made here tells the others to read the disk again, whichever screen made it. A catch-up with the
  // disk that a hint asked for is someone else's change, so it's never passed on, and hints can't bounce back and forth
  useEffect(() => {
    if (!hub) return
    const j = hub.join(`${where}:vault`, (h) => h.t === 'changed' && void refresh())
    let timer: ReturnType<typeof setTimeout> | undefined
    const send = () => {
      timer = undefined
      j.send({ t: 'changed', by: meNow.current })
    }
    const off = vault.on((e) => {
      if (e.type === 'reindexed' && reading.current) return
      clearTimeout(timer)
      timer = setTimeout(send, 60)
    })
    return () => {
      off()
      // A change waiting to be told still goes out
      if (timer !== undefined) {
        clearTimeout(timer)
        send()
      }
      j.leave()
    }
  }, [hub, vault, refresh, where])
  return <HatchContext.Provider value={value}>{children}</HatchContext.Provider>
}

/** Everything the provider holds. Throws outside one, which is always a mistake */
export function useHatch(): Hatch {
  const h = useContext(HatchContext)
  if (!h) throw new Error('Hatch hooks need a <HatchProvider> above them')
  return h
}

export const useVault = () => useHatch().vault
export const useTeam = () => useHatch().team

/**
 * Listen for hints on a key while mounted
 *
 * @returns A way to send on the same key (does nothing when live is off)
 */
export function useLive(key: string, listen: (h: Hint) => void): (h: Hint) => void {
  const { hub, scope } = useHatch()
  const full = `${scope}:${key}`
  const latest = useRef(listen)
  const send = useRef<(h: Hint) => void>(() => {})
  useEffect(() => {
    latest.current = listen
  })
  useEffect(() => {
    if (!hub) return
    const j = hub.join(full, (h) => latest.current(h))
    send.current = j.send
    return () => {
      send.current = () => {}
      j.leave()
    }
  }, [hub, full])
  return useCallback((h: Hint) => send.current(h), [])
}
