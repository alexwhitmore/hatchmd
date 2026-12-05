import { readSiteConfig, type RemoteSite, type SiteConfig, writeSiteConfig } from '@hatch/publish'
import { useEffect, useRef } from 'react'
import { isAction, usePending } from '../actions.ts'
import type { Store } from '../store.ts'

/**
 * A hosted site's settings as the Publish panel shows them: what the server
 * last said, with this device's changes that are still on their way applied
 * on top (actions.ts). The server's answer to each change takes its place,
 * also for changes sent after a reload and before the site has loaded here
 * (matched by its address, since its id isn't known yet).
 *
 * `answers` counts those answers, so a site list asked for before the latest
 * one can't put an older state back.
 */
export function useSiteChanges(store: Store, served: RemoteSite | null, hosted: string | undefined, setServed: (s: RemoteSite) => void) {
  const key = `site:${served?.id ?? ''}`
  const shown = usePending(store.actions, key, served, (r, a) => (r && isAction(a, 'updateSite') ? { ...r, ...a.input.body } : r))
  const answers = useRef(0)
  useEffect(
    () =>
      store.actions.onAnswer((a, out) => {
        const site = isAction(a, 'updateSite') ? (out as { site?: RemoteSite } | null)?.site : undefined
        if (!site || site.slug !== hosted) return
        answers.current++
        setServed(site)
      }),
    [store, hosted, setServed],
  )
  return { key, shown, answers }
}

/**
 * The vault's own newsletter setting (which puts the sign-up form on the
 * site's pages) follows what the server says, so a switch it refused never
 * leaves the pages asking for subscribers. The settings as now saved, or null
 * when nothing changed.
 */
export async function followNewsletter(vault: Parameters<typeof readSiteConfig>[0], site: RemoteSite): Promise<SiteConfig | null> {
  const now = await readSiteConfig(vault)
  if (!now || !!now.newsletter === site.newsletter) return null
  const next = { ...now, newsletter: site.newsletter }
  await writeSiteConfig(vault, next)
  return next
}
