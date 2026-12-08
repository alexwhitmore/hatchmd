import type { HatchPlugin } from '@hatch/plugin-api'
import { createElement } from 'react'
import { chatCode, deferred, mountLater } from '../deferred.ts'
import type { Store } from '../store.ts'
import { StoreContext } from '../storeContext.ts'

/** The chat as a built-in plugin: its panel in the right sidebar. The panel's screen is deferred code (ChatPanel.tsx) */
export function chatPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'ai',
      name: 'Chat',
      version: '1.0.0',
      description: 'Ask about your notes and get changes as diffs you accept or reject. Uses your own API key, or an agent installed on this computer.',
      permissions: ['ui', 'vault:read', 'vault:write'],
      icon: 'chat',
      builtin: true,
    },
    activate(ctx) {
      // The panel's screen and the chat itself (store.ai.load) arrive together, so it draws once, complete
      const code = deferred(() => Promise.all([chatCode.get(), store.ai.load()]).then(([m]) => m))
      ctx.ui!.addPanel({
        id: 'chat',
        title: 'Chat',
        icon: 'chat',
        render: (el) => mountLater(el, code, (m) => createElement(StoreContext.Provider, { value: store }, createElement(m.ChatPanel)), 'h-chat-host'),
      })
    },
  }
}
