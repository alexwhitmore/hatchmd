'use client'

import { HatchProvider, type LiveOptions } from '@hatch/react'
import { starterWorkspace, Team } from '@hatch/team-model'
import { openBrowserVault } from '@hatch/platform/web'
import { Vault } from '@hatch/vault'
import { type ReactNode, useEffect, useRef, useState } from 'react'

/** One open per vault for the page, so StrictMode's second mount (or two providers) never seeds it twice */
const opening = new Map<string, Promise<{ vault: Vault; team: Team; scope: string }>>()

export interface HatchVaultProps {
  /** Which vault in this browser: letters, digits, - and _. "app" unless you say */
  vaultKey?: string
  /** Who is using this device: posts and new tasks go out under this name */
  me: string
  /** Files to start an empty vault with. A small team workspace (projects, docs, a channel) unless you say */
  seed?: () => Record<string, string> | Promise<Record<string, string>>
  /** How live hints reach others. Other tabs on this device unless you say */
  live?: LiveOptions | false
  /** Shown while the vault opens (a few milliseconds from the browser's own storage) */
  fallback?: ReactNode
  children: ReactNode
}

/**
 * A Hatch vault in the browser's private storage (OPFS), kept between visits
 * and apart from the vault Hatch's own web app keeps there,
 * with the hooks from @hatch/react in reach of everything inside.
 * Swap it for your own `<HatchProvider vault={...}>` to open a folder, a
 * server vault or anything else with a FileSystem.
 */
export function HatchVault({ vaultKey = 'app', me, seed = () => starterWorkspace(), live, fallback = null, children }: HatchVaultProps) {
  const [open, setOpen] = useState<{ vault: Vault; team: Team; scope: string } | null>(null)
  // Read once: a new seed only matters for a vault that's empty, and the vault opens once
  const firstSeed = useRef(seed)
  useEffect(() => {
    let current = true
    let ready = opening.get(vaultKey)
    if (!ready) {
      ready = (async () => {
        const opened = await openBrowserVault(vaultKey, async () => firstSeed.current())
        const vault = await Vault.open(opened.fs, opened.name)
        return { vault, team: new Team(vault), scope: opened.location ?? opened.name }
      })()
      opening.set(vaultKey, ready)
    }
    void ready.then((v) => {
      if (current) setOpen(v)
    })
    return () => {
      current = false
    }
  }, [vaultKey])
  if (!open) return fallback
  return (
    <HatchProvider vault={open.vault} team={open.team} me={me} live={live} scope={open.scope}>
      {children}
    </HatchProvider>
  )
}
