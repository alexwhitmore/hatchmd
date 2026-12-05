import type { HatchPlugin } from '@hatch/plugin-api'
import { readSiteConfig, selectNotes, type SiteConfig } from '@hatch/publish'
import type { Vault } from '@hatch/vault'
import { useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { sitePageCode, useDeferred } from './deferred.ts'
import type { Store } from './store.ts'

/**
 * The Site panel: the open note as it will look on the vault's site, beside
 * it, updating as you write. Its tab shows only for notes the site publishes.
 * The builder loads when the panel first opens (components/SitePage.tsx).
 */

const SITE_FILE = '.hatch/site.json'

/** The vault's site settings, read again when they change */
class SiteWatch {
  config: SiteConfig | null = null
  private vault: Vault | null = null
  private off: (() => void) | null = null
  private listeners = new Set<() => void>()

  constructor(private store: Store) {}

  follow() {
    const vault = this.store.state.vault
    if (vault === this.vault) return
    this.off?.()
    this.vault = vault
    this.config = null
    this.emit()
    if (!vault) return
    // Only the latest read counts, so a slow earlier one can't bring back old settings
    let reads = 0
    const read = () => {
      const n = ++reads
      void readSiteConfig(vault).then((c) => {
        if (this.vault !== vault || n !== reads) return
        this.config = c
        this.emit()
      })
    }
    read()
    this.off = vault.on((e) => {
      const paths = e.type === 'renamed' ? [e.from, e.to] : e.type === 'reindexed' ? [...e.changed, ...e.removed] : e.type === 'moved' ? e.moves.flat() : [e.path]
      if (paths.includes(SITE_FILE)) read()
    })
  }

  stop() {
    this.off?.()
    this.off = null
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private emit() {
    for (const fn of this.listeners) fn()
  }

  /** Whether the site publishes the open note */
  publishesActive(): boolean {
    const path = this.store.activeFile()
    const meta = path?.endsWith('.md') ? this.vault?.get(path) : undefined
    return !!(this.config && meta && selectNotes([meta], this.config).length)
  }
}

function SitePanel({ store, watch }: { store: Store; watch: SiteWatch }) {
  const config = useSyncExternalStore(watch.subscribe, () => watch.config)
  const mod = useDeferred(sitePageCode, true)
  if (!config) return <p className="h-panel-empty">This vault has no site yet. Start one in Settings, Publish.</p>
  return mod ? <mod.SitePage store={store} config={config} /> : null
}

/** The Site panel as a built-in plugin, so it can be turned off */
export function sitePagePlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'site-page',
      name: 'Site preview',
      version: '1.0.0',
      description: 'Shows the open note as a page of your site, beside it, updating as you write.',
      permissions: ['vault:read', 'ui'],
      icon: 'eye',
      builtin: true,
    },
    activate(ctx) {
      const watch = new SiteWatch(store)
      watch.follow()
      const off = store.subscribe(() => watch.follow())
      // The tab's `when` is asked again on app changes, and the settings arrive after the vault. An empty change asks it
      const offWatch = watch.subscribe(() => store.set({}))
      ctx.subscriptions.push(() => (off(), offWatch(), watch.stop()))
      ctx.ui!.addPanel({
        id: 'site',
        title: 'Site',
        icon: 'eye',
        when: () => watch.publishesActive(),
        render: (el) => {
          const box = document.createElement('div')
          box.className = 'h-site-page-box'
          el.append(box)
          const root = createRoot(box)
          root.render(<SitePanel store={store} watch={watch} />)
          return () => void setTimeout(() => root.unmount())
        },
      })
    },
  }
}
