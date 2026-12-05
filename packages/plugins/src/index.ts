import type { HatchPlugin } from '@hatch/plugin-api'
import { backlinksPlugin, mathDiagramsPlugin, dailyNotesPlugin, outlinePlugin, tagsPlugin, componentsPlugin, utilitiesPlugin, wordCountPlugin } from './core-plugins.ts'
import { attachmentsPlugin } from './attachments.ts'
import { graphPlugin } from './graph.ts'
import { slashPlugin } from './slash.ts'

export * from './core-plugins.ts'
export { graphPlugin, warmGraph } from './graph.ts'
export { buildGraph } from './graphView.ts'
export { attachmentsPlugin } from './attachments.ts'
export { slashPlugin } from './slash.ts'
export { slashExtension, defaultSlashItems, type SlashItem } from '@hatch/editor'

/** Plugins that ship with Hatch. Each can be turned off in Settings. */
export const builtinPlugins: HatchPlugin[] = [
  slashPlugin,
  mathDiagramsPlugin,
  componentsPlugin,
  outlinePlugin,
  backlinksPlugin,
  graphPlugin,
  attachmentsPlugin,
  tagsPlugin,
  wordCountPlugin,
  dailyNotesPlugin,
  utilitiesPlugin,
].map((p) => ({ ...p, manifest: { ...p.manifest, builtin: true } }))
