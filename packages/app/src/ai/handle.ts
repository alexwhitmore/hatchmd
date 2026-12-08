import { createApi } from '@hatch/api'
import type { Store } from '../store.ts'
import type { ChatController } from './chat.ts'
import { type AccountSide, AiConfig } from './config.ts'

/** Full id of the chat panel, for `store.togglePanel` */
export const CHAT_PANEL = 'ai:chat'

/**
 * The chat as the rest of the app sees it, without the chat itself: its
 * controller (conversations, proposals, agents) loads the first time the chat
 * is opened or named in the address, not with the app. Settings and keys
 * (`config`) are here, since Settings, Ask AI and sign-in use them alone
 */
export class ChatHandle {
  /** The chat once it has loaded */
  loaded: ChatController | null = null
  private loading: Promise<ChatController> | null = null
  private made: AiConfig | null = null
  /** A chat the address names, while the chat loads to open it */
  private resuming: string | null = null

  constructor(private store: Store) {}

  /** Settings and keys. Made on first use: the store isn't finished when the handle is created */
  get config(): AiConfig {
    return (this.made ??= new AiConfig(this.store.platform, undefined, () => accountKeys(this.store)))
  }

  /** The chat, loading it the first time */
  load(): Promise<ChatController> {
    return (this.loading ??= import('./chat.ts').then((m) => (this.loaded = new m.ChatController(this.store))))
  }

  /** The chat the address should name */
  addressed(): string | null {
    return this.loaded ? this.loaded.addressed() : this.resuming
  }

  /** Open the chat panel. `fresh` starts a new conversation */
  show(fresh = false, draft?: string) {
    // AI chat is turned off (Settings, Features)
    if (!this.store.state.features.ai) return
    void this.load().then((chat) => chat.show(fresh, draft))
  }

  /** Open a saved chat named in the address */
  async resume(id: string) {
    this.resuming = id
    const chat = await this.load()
    if (this.resuming === id) this.resuming = null
    await chat.resume(id)
  }

  newChat() {
    this.resuming = null
    this.loaded?.newChat()
  }

  /** AI chat was turned off (Settings, Features): the turn stops and agents close */
  turnOff() {
    this.loaded?.turnOff()
  }
}

/** The signed-in account's key store, on the web only: the desktop keeps keys in the system keychain */
function accountKeys(store: Store): AccountSide {
  const client = store.accountClient
  if (store.platform.secrets || !client?.request) return null
  const { user, checked } = store.state.account
  if (!user) return checked ? null : 'checking'
  const api = createApi(client.request.bind(client))
  return {
    user: user.id,
    list: () => api.aiKeys(),
    keep: async (on) => {
      await api.keepAiKeys({ body: { on } })
    },
    set: async (name, key) => {
      await api.setAiKey({ params: { name }, body: { key } })
    },
    remove: async (name) => {
      await api.removeAiKey({ params: { name } })
    },
  }
}
