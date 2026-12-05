import { definePlugin, localVault } from '@hatch/plugin-api'

/**
 * Graph view: notes as dots, links as lines (graphView.ts draws it). The
 * drawing code loads when the panel first opens, or earlier through warmGraph,
 * so it isn't part of the app's startup.
 */

/** Fetch the graph's drawing code ahead of time */
export const warmGraph = () => import('./graphView.ts')

export const graphPlugin = definePlugin({
  id: 'graph',
  icon: 'graph',
  name: 'Graph',
  description: 'See how notes link together, around the open note or across the vault.',
  permissions: ['ui', 'vault:read'],
  activate(ctx) {
    ctx.ui.addCommand({ id: 'open', title: 'Open graph', icon: 'graph', hotkey: 'Mod-Shift-g', run: () => ctx.ui.showPanel('graph') })

    ctx.ui.addPanel({
      id: 'graph',
      title: 'Graph',
      icon: 'graph',
      hotkey: 'Mod-Shift-g',
      render(root) {
        let stop: (() => void) | undefined
        let gone = false
        void warmGraph().then((m) => {
          if (!gone) stop = m.renderGraph(root, { settings: ctx.settings, workspace: ctx.workspace, ui: ctx.ui, vault: localVault(ctx.vault) })
        })
        return () => {
          gone = true
          stop?.()
        }
      },
    })
  },
})
