import type { HatchPlugin } from '@hatch/plugin-api'
import { attentionPlugin } from './attention/plugin.tsx'
import { commentsPlugin } from './comments.tsx'
import { gitBackupPlugin } from './gitBackup.tsx'
import { historyPlugin } from './historyPanel.tsx'
import { sitePagePlugin } from './sitePagePanel.tsx'
import { slidesPlugin } from './slidesPanel.tsx'
import type { Store } from './store.ts'

/** The built-in plugins that need the app itself, in the order their panels show */
export const appPlugins = (store: Store): HatchPlugin[] => [historyPlugin(store), gitBackupPlugin(store), commentsPlugin(store), slidesPlugin(store), sitePagePlugin(store), attentionPlugin(store)]
