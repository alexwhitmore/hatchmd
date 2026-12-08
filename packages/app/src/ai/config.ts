import { type AgentStatus, ANTHROPIC_MODELS, ChatFailure, type ChatProvider, type ModelInfo, OPENAI_BASE } from '@hatch/ai'
import type { Platform } from '@hatch/platform'
import { type KeyStore, keyStoreFor } from './keys.ts'

/** A service reached with an API key */
export type KeyProvider = 'anthropic' | 'openai'
/** What can answer: a service, or an agent on this computer (`agent:claude`) */
export type ProviderId = KeyProvider | `agent:${string}`

export const PROVIDER_NAMES: Record<KeyProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI-compatible' }

/** The choices kept in this device's settings. No key is ever in here */
export interface AiSettings {
  provider: ProviderId
  /** The model picked for each service */
  models: Partial<Record<KeyProvider, string>>
  /** Where the OpenAI-compatible service is. Empty means OpenAI itself */
  openaiBaseUrl: string
}

/**
 * Keys kept in the person's Hatch account (sealed on the server, aiKeys.ts),
 * for the web, where a browser can clear the site's storage. The person
 * turns it on; the server holds that choice, so every device sees the same.
 */
export interface AccountKeys {
  /** The signed-in account. Keys belong to it, and leave this device when it signs out */
  user: string
  list(): Promise<{ on: boolean; keys: { name: string; key: string }[] }>
  keep(on: boolean): Promise<void>
  set(name: KeyProvider, key: string): Promise<void>
  remove(name: KeyProvider): Promise<void>
}

/** What the account side is: signed in (its keys), nobody signed in, or not known yet (still asking who) */
export type AccountSide = AccountKeys | null | 'checking'

/** The account answers within this, or the device's own keys are used */
const ACCOUNT_WAIT = 8000
const KEPT_FOR = 'ai.keptFor'
const PROVIDERS = ['anthropic', 'openai'] as const

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('The account didn’t answer')), ACCOUNT_WAIT)
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e instanceof Error ? e : new Error(String(e)))),
    )
  })
}

export interface AiState {
  settings: AiSettings
  /** Which services have a key saved */
  hasKey: Record<KeyProvider, boolean>
  /** The account keeps the keys too. Null until asked, or when there's no account to ask */
  inAccount: boolean | null
  /** Agents on this computer. Null until looked up, empty where there can be none */
  agents: AgentStatus[] | null
  /** Models each service offers, once asked */
  models: Partial<Record<KeyProvider, ModelInfo[]>>
  /** Why the last model list could not be fetched */
  modelError: Partial<Record<KeyProvider, string>>
  loaded: boolean
}

const DEFAULTS: AiSettings = { provider: 'anthropic', models: {}, openaiBaseUrl: '' }
const KEY = 'ai'
/** The last model list each service gave, so the picker opens with all of it rather than growing once the service answers */
const LISTS = 'ai.modelLists'
type SavedLists = Partial<Record<KeyProvider, { models: ModelInfo[]; base?: string }>>

/**
 * The chat's settings and keys on this device. Settings (which provider,
 * which model, a base URL) go in device settings. Keys go in the key store
 * and nowhere else. Nothing here touches the vault.
 */
export class AiConfig {
  state: AiState
  readonly keys: KeyStore
  private listeners = new Set<() => void>()

  constructor(
    private platform: Pick<Platform, 'settings' | 'secrets' | 'agents'>,
    keys?: KeyStore,
    /** The signed-in account's key store, asked each time (people sign in and out) */
    private account: () => AccountSide = () => null,
  ) {
    this.keys = keys ?? keyStoreFor(platform)
    const saved = platform.settings.get<Partial<AiSettings>>(KEY, {})
    const settings = { ...DEFAULTS, ...saved, models: { ...saved.models } }
    this.state = {
      settings,
      hasKey: { anthropic: false, openai: false },
      inAccount: null,
      agents: platform.agents ? null : [],
      models: this.savedLists(settings.openaiBaseUrl),
      modelError: {},
      loaded: false,
    }
  }

  /** The lists kept from last time. OpenAI-compatible's only counts for the server it came from */
  private savedLists(base: string): AiState['models'] {
    const lists = this.platform.settings.get<SavedLists>(LISTS, {})
    const models: AiState['models'] = {}
    if (lists.anthropic?.models.length) models.anthropic = lists.anthropic.models
    if (lists.openai?.models.length && (lists.openai.base ?? '') === base) models.openai = lists.openai.models
    return models
  }
  /** Keep (or forget) a service's list on this device, and show it */
  private setList(provider: KeyProvider, models: ModelInfo[] | undefined) {
    const lists = { ...this.platform.settings.get<SavedLists>(LISTS, {}) }
    if (models) lists[provider] = provider === 'openai' ? { models, base: this.state.settings.openaiBaseUrl } : { models }
    else delete lists[provider]
    this.platform.settings.set(LISTS, lists)
    this.set({ models: { ...this.state.models, [provider]: models } })
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  get = () => this.state
  private set(patch: Partial<AiState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn()
  }
  private save(patch: Partial<AiSettings>) {
    const settings = { ...this.state.settings, ...patch }
    this.platform.settings.set(KEY, settings)
    this.set({ settings })
  }

  private loading: Promise<void> | null = null
  /** Who the last load was for: an account id, 'none', or 'checking' */
  private loadedFor: string | null = null
  private who(): string {
    const a = this.account()
    return a === 'checking' ? 'checking' : (a?.user ?? 'none')
  }
  private signedIn(): AccountKeys | null {
    const a = this.account()
    return a && a !== 'checking' ? a : null
  }

  /**
   * Find out which keys are saved and which agents are installed. Safe to call
   * often: it runs again when someone signs in or out, and until it's known who is.
   */
  load(): Promise<void> {
    const who = this.who()
    if (!this.loading || this.loadedFor !== who || who === 'checking') {
      this.loadedFor = who
      this.loading = (async () => {
        await this.keys.check?.()
        await this.fromAccount()
        const [anthropic, openai, agents] = await Promise.all([
          this.keys.get('anthropic').catch(() => null),
          this.keys.get('openai').catch(() => null),
          this.state.agents ? Promise.resolve(this.state.agents) : (this.platform.agents?.agents().catch(() => []) ?? Promise.resolve([])),
        ])
        this.set({ hasKey: { anthropic: !!anthropic, openai: !!openai }, agents, loaded: true })
      })()
    }
    return this.loading
  }

  /**
   * Line this device's keys up with the account. When the account keeps keys,
   * it is where they live: its copies go on this device (the browser may have
   * cleared them, or another device changed one). When the account that kept
   * them signed out, or another signed in, its keys leave this device.
   * Offline, the device's own keys are all there is.
   */
  private async fromAccount() {
    const account = this.signedIn()
    const keptFor = this.platform.settings.get<string | null>(KEPT_FOR, null)
    if (keptFor && keptFor !== account?.user && this.who() !== 'checking') {
      for (const name of PROVIDERS) await this.keys.remove(name).catch(() => {})
      this.platform.settings.set(KEPT_FOR, null)
    }
    if (!account) return this.set({ inAccount: null })
    try {
      const { on, keys } = await withTimeout(account.list())
      if (this.signedIn()?.user !== account.user) return
      if (on) {
        for (const { name, key } of keys) if ((name === 'anthropic' || name === 'openai') && (await this.keys.get(name).catch(() => null)) !== key) await this.keys.set(name, key)
        this.platform.settings.set(KEPT_FOR, account.user)
      } else if (keptFor === account.user) this.platform.settings.set(KEPT_FOR, null)
      this.set({ inAccount: on })
    } catch {
      this.set({ inAccount: null })
    }
  }

  /** Whether keys can be kept in the account here: the web, signed in */
  get canKeepInAccount() {
    return !this.platform.secrets && !!this.signedIn()
  }

  /** Keep this device's keys in the account too, or take them out of it (which deletes the account's copies) */
  async setInAccount(on: boolean) {
    await this.load()
    const account = this.signedIn()
    if (!account) throw new Error('Sign in to keep keys in your account.')
    await withTimeout(account.keep(on))
    this.set({ inAccount: on })
    this.platform.settings.set(KEPT_FOR, on ? account.user : null)
    if (!on) return
    try {
      for (const name of PROVIDERS) {
        const key = await this.keys.get(name).catch(() => null)
        if (key) await withTimeout(account.set(name, key))
      }
    } catch (e) {
      // Some went up and some didn't: say so, and show what the account really holds
      this.loading = null
      await this.load()
      throw e
    }
  }

  /** Look for agents again (one may have been installed since) */
  async refreshAgents() {
    if (!this.platform.agents) return
    this.set({ agents: await this.platform.agents.agents().catch(() => []) })
  }

  get canRunAgents() {
    return !!this.platform.agents
  }

  key(provider: KeyProvider): Promise<string | null> {
    return this.keys.get(provider).catch(() => null)
  }
  /** Save a key on this device, and in the account when it keeps them. Says whether the account took it */
  async setKey(provider: KeyProvider, value: string): Promise<{ account: 'saved' | 'failed' | 'off' }> {
    const key = value.trim()
    if (!key) return { account: 'off' }
    // The device first: it never waits on the network
    await this.keys.set(provider, key)
    // The last list stays until this key's answer replaces it
    this.set({ hasKey: { ...this.state.hasKey, [provider]: true } })
    this.fresh.delete(provider)
    void this.refreshModels(provider)
    const account = this.signedIn()
    if (!account) return { account: 'off' }
    // Asked fresh: another device may have turned it on or off since this one looked
    try {
      const { on } = await withTimeout(account.list())
      this.set({ inAccount: on })
      if (!on) return { account: 'off' }
      await withTimeout(account.set(provider, key))
      return { account: 'saved' }
    } catch {
      return { account: this.state.inAccount === false ? 'off' : 'failed' }
    }
  }
  /** Remove a key from this device, and from the account, so it doesn't come back on the next visit */
  async removeKey(provider: KeyProvider) {
    const account = this.signedIn()
    if (account) {
      try {
        await withTimeout(account.remove(provider))
      } catch (e) {
        // Off in the account: it holds nothing to come back. Otherwise the person tries again
        if (this.state.inAccount !== false) throw e
      }
    }
    await this.keys.remove(provider)
    this.set({ hasKey: { ...this.state.hasKey, [provider]: false } })
    this.fresh.delete(provider)
    this.setList(provider, undefined)
  }

  setProvider(provider: ProviderId) {
    this.save({ provider })
  }
  setModel(provider: KeyProvider, model: string) {
    this.save({ models: { ...this.state.settings.models, [provider]: model.trim() } })
  }
  setBaseUrl(url: string) {
    if (url.trim() === this.state.settings.openaiBaseUrl) return
    this.save({ openaiBaseUrl: url.trim() })
    this.fresh.delete('openai')
    this.setList('openai', undefined)
  }

  /** The service a key provider talks to, with the key in it. Null when it has no key and needs one */
  async service(provider: KeyProvider): Promise<ChatProvider | null> {
    const key = await this.key(provider)
    const { anthropicProvider, openAiProvider } = await import('./services.ts')
    if (provider === 'anthropic') return key ? anthropicProvider({ apiKey: key }) : null
    const base = this.state.settings.openaiBaseUrl
    // A server of your own (Ollama, LM Studio) may ask for no key. OpenAI itself always does
    if (!key && (!base || base.replace(/\/+$/, '') === OPENAI_BASE)) return null
    return openAiProvider({ apiKey: key ?? '', baseUrl: base })
  }

  /** The model to use for a service: the one picked, else the first one known */
  model(provider: KeyProvider): string {
    return this.state.settings.models[provider] || this.modelsFor(provider)[0]?.id || ''
  }
  modelsFor(provider: KeyProvider): ModelInfo[] {
    return this.state.models[provider] ?? (provider === 'anthropic' ? ANTHROPIC_MODELS : [])
  }

  /** Services asked for their models since the app started */
  private fresh = new Set<KeyProvider>()
  /**
   * Get each keyed service's models before anyone opens the picker, once per
   * app start. The list kept from last time shows meanwhile.
   */
  async prefetchModels() {
    await this.load()
    for (const p of PROVIDERS) if (!this.fresh.has(p) && (this.state.hasKey[p] || (p === 'openai' && this.state.settings.openaiBaseUrl))) void this.refreshModels(p)
  }

  /** Ask the service which models it has */
  async refreshModels(provider: KeyProvider) {
    this.fresh.add(provider)
    try {
      const service = await this.service(provider)
      if (!service?.models) return
      const models = await service.models()
      this.setList(provider, models)
      this.set({ modelError: { ...this.state.modelError, [provider]: undefined } })
    } catch (e) {
      this.set({ modelError: { ...this.state.modelError, [provider]: e instanceof ChatFailure ? e.message : 'Could not get the list of models.' } })
    }
  }
}
