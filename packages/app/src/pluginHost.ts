import { pickData } from '@hatch/blocks'
import { PluginHost } from '@hatch/plugin-api'
import { forgetSources, refreshSources, setSourceReader } from './liveData.ts'
import type { Store } from './store.ts'

/**
 * The plugin host, wired to the app: the vault, the open editor, panels and
 * views, safe note writes and live channels. Built once by the store.
 */
export function createPluginHost(store: Store): PluginHost {
  const host = new PluginHost({
    vault: () => store.state.vault,
    showPanel: (id) => {
      if (store.state.panel !== id) store.togglePanel(id)
      // Keyboard users land in the panel they asked for
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-rightpanel-tab[aria-selected="true"]')?.focus())
    },
    activeEditor: () => store.editor,
    settings: store.platform.settings,
    workspace: {
      activeNote: () => store.activeFile(),
      openNote: (p) => store.open(p),
      openLink: (t) => store.openLink(t),
      setHeading: (id) => store.router.heading(id, false),
      search: (q) => store.openPalette(q),
      notify: (m, o) => store.notify(m, o?.kind),
    },
    openView: (path) => store.open(path),
    edit: (path, change) => editNote(store, path, change),
    channel: (key) => store.syncing.pluginChannel(key),
    data: {
      ...(store.platform.local ? { local: store.platform.local } : {}),
      refresh: (id) => refreshSources(id),
    },
  })
  // Blocks that read a plugin's source ask the host, and pick their values out of its answer like any other
  setSourceReader(async (address, spec) => {
    const got = await host.data.read(address, spec.owner)
    return 'json' in got ? { values: pickData(spec, got.json) } : got
  })
  // A plugin turned on or off, or another vault's: what sources said before may not hold
  host.data.sources.subscribe(() => forgetSources())
  host.data.actions.subscribe(() => forgetSources())
  return host
}

/**
 * A plugin changes a note (`append`, `update`): from its text right now, with
 * unsaved typing saved first, one write at a time with the app's own, and
 * taken by the open editor like any outside change
 */
function editNote(store: Store, path: string, change: (text: string | null) => string | null): Promise<string | null> {
  return store.serial(async () => {
    const v = store.state.vault
    if (!v) throw new Error('No vault is open')
    if (store.holds(path)) await store.flushActive()
    // Missing is null. A note that's there but can't be read stops here, so an append never replaces it
    const there = v.has(path) || (await v.fs.exists(path))
    const cur = there ? await v.read(path) : null
    const next = change(cur)
    if (typeof next !== 'string' || next === cur) return cur
    // What it said before stays in History, like any change the person didn't type
    if (cur !== null) void store.history.snapshot(path, cur)
    await v.write(path, next)
    await store.takeFromDisk(path)
    store.set({ tree: v.tree(), indexVersion: store.state.indexVersion + 1 })
    store.syncing.cloud?.soon()
    return next
  })
}
