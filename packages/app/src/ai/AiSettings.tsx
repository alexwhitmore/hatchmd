import { OPENAI_BASE, customAssistant } from '@hatch/ai'
import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { Button, SwitchRow } from '../components/ui.tsx'
import { useDraft } from '../hooks.ts'
import { useAppState, useStore } from '../store.ts'
import { type KeyProvider, PROVIDER_NAMES } from './config.ts'
import { Select } from '../components/Select.tsx'
import { modelOptions, providerOptions } from './pickerOptions.ts'
import { allAssistants, sendToPrefs, setSendToPrefs } from './sendTo.ts'

/**
 * Settings, AI: agents on this computer (desktop), API keys, and which
 * provider and model the chat starts with. Keys go to the key store only.
 */
export function AiSettings() {
  const store = useStore()
  const config = store.ai.config
  const ai = useSyncExternalStore(config.subscribe, config.get)
  const ids = { provider: useId(), base: useId() }
  const [base, setBase] = useDraft(ai.settings.openaiBaseUrl)
  // Again when someone signs in or out: the account may keep keys
  const who = useAppState((st) => (st.account.checked ? (st.account.user?.id ?? 'none') : 'checking'))
  useEffect(() => {
    void config.load().then(() => void config.refreshAgents())
    void config.prefetchModels()
  }, [config, who])
  const agents = ai.agents ?? []
  const found = agents.filter((a) => a.found)

  return (
    <div className="h-ai-settings">
      <p className="h-settings-intro">The chat reads your notes to answer. It never changes one on its own: you see each change as a diff and accept or reject it.</p>

      <SendToSettings />

      <h4 className="h-settings-section">Agents on this computer</h4>
      {config.canRunAgents ? (
        <>
          <p className="h-settings-intro">
            Hatch can talk to an agent you installed and signed in to yourself. It starts the agent in your vault folder and never sees your sign-in. Using Claude Code here draws from your plan's
            monthly Agent SDK credit, billed at API rates.
          </p>
          {ai.agents === null && <p className="h-help">Looking for agents</p>}
          {agents.map((a) => (
            <div key={a.id} className="h-setting h-ai-agent" data-agent={a.id}>
              <div className="h-setting-text">
                <span className="h-setting-label">{a.name}</span>
                {a.found ? (
                  <p className="h-setting-desc">
                    Found. If it says it is not signed in, run <code>{a.signIn}</code> in a terminal and sign in there.
                  </p>
                ) : (
                  <>
                    <p className="h-setting-desc">Not found. To install it, run this in a terminal. Then sign in by running {a.signIn}.</p>
                    <Command text={a.install} />
                  </>
                )}
              </div>
              <span className={`h-badge ${a.found ? 'success' : ''}`}>{a.found ? 'Found' : 'Not found'}</span>
            </div>
          ))}
          <div className="h-settings-actions">
            <Button onClick={() => void config.refreshAgents()}>Look again</Button>
          </div>
        </>
      ) : (
        <p className="h-settings-intro">Agents like Claude Code, Codex and Gemini CLI run in the Hatch desktop app, on the computer they are installed on. Here, the chat uses an API key.</p>
      )}

      <h4 className="h-settings-section">API keys</h4>
      <p className="h-settings-intro">
        {config.keys.where === 'keychain'
          ? 'A key is kept in this computer’s keychain. It is never put in your vault and never synced.'
          : config.keys.where === 'device'
            ? 'A key stays on this device. It is never put in your vault and never synced.'
            : config.canRunAgents
              ? 'This computer has no keychain Hatch can use, so a key is kept only until you close Hatch. Install a keychain such as GNOME Keyring or KWallet to keep it.'
              : 'This browser won’t store a key, so it is kept only until you close Hatch.'}
      </p>
      {config.canKeepInAccount && <KeepInAccount />}
      <KeyField provider="anthropic" help="From console.anthropic.com. Requests go straight from this device to Anthropic." />
      <div className="h-field">
        <label htmlFor={ids.base}>OpenAI-compatible address</label>
        <input
          id={ids.base}
          className="h-input"
          type="url"
          inputMode="url"
          placeholder={OPENAI_BASE}
          value={base}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setBase(e.target.value)}
          onBlur={() => base.trim() !== ai.settings.openaiBaseUrl && (config.setBaseUrl(base), void config.refreshModels('openai'))}
          aria-describedby={`${ids.base}-help`}
        />
        <p className="h-help" id={`${ids.base}-help`}>
          Leave empty for OpenAI. For OpenRouter use https://openrouter.ai/api/v1. For Ollama on this computer use http://localhost:11434/v1, which needs no key.
        </p>
      </div>
      <KeyField provider="openai" help="For the address above." />

      <h4 className="h-settings-section">Default</h4>
      <div className="h-field">
        <label htmlFor={ids.provider}>Provider</label>
        <Select id={ids.provider} value={ai.settings.provider} options={providerOptions(ai.settings.provider, found)} onChange={(p) => config.setProvider(p)} />
      </div>
      <ModelField provider="anthropic" />
      <ModelField provider="openai" />
    </div>
  )
}

/**
 * The web's way to keep keys when the browser clears the site's storage: in
 * the person's account, sealed on the server. Off until they turn it on.
 */
function KeepInAccount() {
  const store = useStore()
  const config = store.ai.config
  const on = useSyncExternalStore(config.subscribe, () => config.state.inAccount)
  return (
    <SwitchRow
      className="h-ai-in-account"
      label="Keep keys in my Hatch account"
      checked={!!on}
      onChange={(v) =>
        void config
          .setInAccount(v)
          .catch(() => store.notify(v ? 'Your account couldn’t keep the keys. Try again when you’re online.' : 'The keys couldn’t be taken out of your account. Try again.', 'error'))
      }
      description="Browsers can clear a site’s storage, and a key with it. With this on, your account keeps a copy, encrypted on the Hatch server, and puts it back when it’s gone. Only you, signed in, can get it back, and signing out takes it off this device. Never in your vault, never in logs or your data download. Turning this off deletes the account’s copy."
    />
  )
}

/** A command to copy and run yourself. Hatch never runs it */
function Command({ text }: { text: string }) {
  const store = useStore()
  return (
    <div className="h-ai-command">
      <code>{text}</code>
      <Button
        size="sm"
        onClick={() => {
          void navigator.clipboard.writeText(text).then(
            () => store.notify('Copied. Paste it in a terminal.'),
            () => store.notify('Couldn’t copy. Select the text and copy it yourself.', 'error'),
          )
        }}
      >
        Copy
      </Button>
    </div>
  )
}

function KeyField({ provider, help }: { provider: KeyProvider; help: string }) {
  const store = useStore()
  const config = store.ai.config
  const has = useSyncExternalStore(config.subscribe, () => config.state.hasKey[provider])
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  const name = PROVIDER_NAMES[provider]
  const save = async () => {
    if (!value.trim()) return
    setBusy(true)
    try {
      const { account } = await config.setKey(provider, value)
      setValue('')
      // Said plainly when it could only be kept in memory: otherwise it looks lost after a reload
      if (account === 'failed') store.notify(`${name} key saved on this device, but your account couldn’t keep it. Try again when you’re online.`, 'error')
      else if (account !== 'saved' && config.keys.where === 'session')
        store.notify(`${name} key kept only until you close Hatch: this ${config.canRunAgents ? 'computer has no keychain' : 'browser wouldn’t store it'}.`, 'error')
    } catch (e) {
      // Electron puts its own words before a message from the main process
      store.notify(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : 'The key could not be saved.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="h-field h-ai-key"
      data-provider={provider}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <label htmlFor={id}>{name} API key</label>
      <div className="h-ai-key-row">
        {/* The saved key is never shown again. Paste a new one to replace it */}
        <input
          id={id}
          className="h-input"
          type="password"
          value={value}
          placeholder={has ? 'Saved. Paste a new key to replace it' : 'Paste a key'}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setValue(e.target.value)}
          aria-describedby={`${id}-help`}
        />
        <Button type="submit" variant="primary" loading={busy} aria-disabled={!value.trim() || undefined}>
          Save key
        </Button>
        {has && (
          <Button variant="danger" onClick={() => void config.removeKey(provider).catch(() => store.notify('The key could not be removed.', 'error'))}>
            Remove key
          </Button>
        )}
      </div>
      <p className="h-help" id={`${id}-help`}>
        {has ? 'A key is saved. ' : ''}
        {help}
      </p>
    </form>
  )
}

function ModelField({ provider }: { provider: KeyProvider }) {
  const store = useStore()
  const config = store.ai.config
  const ai = useSyncExternalStore(config.subscribe, config.get)
  const id = useId()
  const models = config.modelsFor(provider)
  const model = config.model(provider)
  const error = ai.modelError[provider]
  return (
    <div className="h-field">
      <label htmlFor={id}>{PROVIDER_NAMES[provider]} model</label>
      {models.length ? (
        <Select id={id} value={model} options={modelOptions(model, models)} onChange={(m) => config.setModel(provider, m)} />
      ) : (
        <input
          id={id}
          className="h-input"
          value={model}
          placeholder="The model's name, as the service writes it"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => config.setModel(provider, e.target.value)}
        />
      )}
      {error && <p className="h-help invalid">{error}</p>}
    </div>
  )
}

/**
 * Send to AI: which assistants the menu lists, and a link of the person's
 * own for any chat Hatch doesn't know. Kept on this device.
 */
function SendToSettings() {
  const store = useStore()
  const [prefs, setPrefs] = useState(() => sendToPrefs(store))
  const ids = { label: useId(), link: useId() }
  const [label, setLabel] = useDraft(prefs.custom?.label ?? '')
  const [link, setLink] = useDraft(prefs.custom?.link ?? '')
  const save = (patch: Parameters<typeof setSendToPrefs>[1]) => {
    setSendToPrefs(store, patch)
    setPrefs(sendToPrefs(store))
  }
  const saveCustom = () => {
    const l = link.trim()
    if (!l) return save({ custom: undefined })
    if (!customAssistant(label, l)) return store.notify('That link needs to start with https:// and have {prompt} where the prompt goes.', 'error')
    save({ custom: { label: label.trim(), link: l } })
  }
  return (
    <>
      <h4 className="h-settings-section">Send to AI</h4>
      <p className="h-settings-intro">
        Send a note, or the text you selected, to an assistant you already use. Hatch opens it with the prompt waiting, and nothing is sent until you press send there. Coding agents open in your vault
        folder, so they can read the note and add to it when you ask.
      </p>
      {allAssistants(store).map((a) => (
        <SwitchRow
          key={a.id}
          className="h-send-to-row"
          label={a.label}
          description={a.hint}
          checked={!prefs.hidden.includes(a.id)}
          onChange={(on) => save({ hidden: on ? prefs.hidden.filter((x) => x !== a.id) : [...prefs.hidden, a.id] })}
        />
      ))}
      <div className="h-field">
        <label htmlFor={ids.label}>Another assistant</label>
        <input id={ids.label} className="h-input" value={label} placeholder="Name" autoComplete="off" onChange={(e) => setLabel(e.target.value)} onBlur={saveCustom} />
      </div>
      <div className="h-field">
        <label htmlFor={ids.link}>Its link</label>
        <input
          id={ids.link}
          className="h-input"
          type="url"
          inputMode="url"
          value={link}
          placeholder="https://chat.example.com/?q={prompt}"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setLink(e.target.value)}
          onBlur={saveCustom}
          aria-describedby={`${ids.link}-help`}
        />
        <p className="h-help" id={`${ids.link}-help`}>
          A web address with {'{prompt}'} where the prompt goes. Leave empty for none.
        </p>
      </div>
    </>
  )
}
