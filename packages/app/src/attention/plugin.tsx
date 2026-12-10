import type { HatchPlugin } from '@hatch/plugin-api'
import { attentionCode, mountLater } from '../deferred.ts'
import type { Store } from '../store.ts'

/**
 * The attention map: where the work in the vault went lately, by area, yours
 * and your agents', and which areas got none. A panel opened when wanted, like
 * the graph. While it's turned off in Settings, Plugins, nothing is recorded.
 */
export function attentionPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'attention',
      name: 'Attention map',
      version: '1.0.0',
      description: 'See where your work and your agents’ work went this week, by area, and which areas got none.',
      permissions: ['ui', 'vault:read'],
      icon: 'attention',
      builtin: true,
    },
    activate(ctx) {
      store.ownEdits.enabled = true
      ctx.subscriptions.push(() => {
        store.ownEdits.enabled = false
      })
      ctx.ui!.addPanel({
        id: 'attention',
        title: 'Attention',
        icon: 'attention',
        render: (el) => mountLater(el, attentionCode, (m) => <m.AttentionPanel store={store} />),
      })
      ctx.ui!.addCommand({ id: 'open', title: 'Open attention map', icon: 'attention', run: () => ctx.ui!.showPanel('attention') })
    },
  }
}
