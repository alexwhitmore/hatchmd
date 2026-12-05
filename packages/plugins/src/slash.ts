import { slashExtension } from '@hatch/editor'
import { definePlugin } from '@hatch/plugin-api'

/** The slash menu as a plugin. The menu itself is the editor's `slashExtension` */
export const slashPlugin = definePlugin({
  id: 'slash-commands',
  icon: 'plus',
  name: 'Slash commands',
  description: 'Type / to insert headings, lists, tables, callouts and more.',
  permissions: ['editor'],
  activate(ctx) {
    ctx.editor.registerExtension(slashExtension())
  },
})
