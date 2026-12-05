import type { ReactNode } from 'react'
import type { HatchPlugin } from '@hatch/plugin-api'
import { historyCode, mountLater } from './deferred.ts'
import type { Store } from './store.ts'

/**
 * The History panel. It lists the versions of the open note kept on this
 * device, and lets other features add a group of their own under it (Git
 * backup adds the note's GitHub backups).
 */

/** Full id of the History panel, for `store.togglePanel` */
export const HISTORY_PANEL = 'history:history'

/** A list of older versions from somewhere else, shown under the ones on this device */
export interface HistoryGroup {
  id: string
  render(): ReactNode
}

class Groups {
  private items: HistoryGroup[] = []
  private listeners = new Set<() => void>()
  all = () => this.items
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  set(items: HistoryGroup[]) {
    this.items = items
    for (const fn of this.listeners) fn()
  }
}
const groupsOf = new WeakMap<Store, Groups>()
export function historyGroups(store: Store) {
  let g = groupsOf.get(store)
  if (!g) groupsOf.set(store, (g = new Groups()))
  return g
}

/** Add a group to the History panel. Returns a function that takes it out again. */
export function addHistoryGroup(store: Store, group: HistoryGroup): () => void {
  const g = historyGroups(store)
  g.set([...g.all().filter((x) => x.id !== group.id), group])
  return () => g.set(g.all().filter((x) => x !== group))
}

/** Open the History panel (it stays open if it already is) */
export function showHistory(store: Store) {
  if (store.state.panel !== HISTORY_PANEL) store.togglePanel(HISTORY_PANEL)
}

/**
 * Version history as a built-in plugin: the History panel and its command.
 * Versions are only recorded while it is on.
 */
export function historyPlugin(store: Store): HatchPlugin {
  store.history.enabled = false
  return {
    manifest: {
      id: 'history',
      name: 'Version history',
      version: '1.0.0',
      description: 'Keeps older versions of your notes on this device, so you can compare and restore them.',
      permissions: ['vault:read', 'vault:write', 'ui'],
      icon: 'history',
      builtin: true,
    },
    activate(ctx) {
      store.history.enabled = true
      ctx.subscriptions.push(() => {
        store.history.enabled = false
      })
      ctx.ui!.addPanel({
        id: 'history',
        title: 'History',
        icon: 'history',
        render: (el) => mountLater(el, historyCode, (m) => <m.HistoryPanel store={store} />),
      })
      ctx.ui!.addCommand({ id: 'show', title: 'Version history', icon: 'history', run: () => showHistory(store) })
    },
  }
}
