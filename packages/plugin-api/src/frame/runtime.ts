/**
 * Runs inside a community plugin's sandboxed iframe. The iframe has an opaque
 * origin: no access to the app, its storage, its keys or (without the
 * `network` permission) the internet. This file rebuilds the plugin API from
 * messages, so a plugin written against the normal API mostly just works:
 *
 *  - Data that plugins read synchronously (the active note, note metadata, the
 *    open note's text) is mirrored here and kept up to date by the app.
 *  - Everything else is a request to the app, which checks the plugin's
 *    permissions before doing anything.
 *
 * Differences from built-in plugins: vault lookups that need the index
 * (search, backlinks, resolveLink, tags) return promises, and editor
 * extensions are not available.
 */

type Msg = Record<string, unknown>
/** What the app sends this frame (sandbox.ts) */
interface HostMsg {
  hatch?: number
  id?: number | string
  result?: unknown
  error?: string
  event?: string
  mode?: string
  manifest?: { permissions?: string[] } & Record<string, unknown>
  mirror?: Partial<Mirror>
  theme?: Record<string, string>
  code?: string
  vaultName?: string
  arg?: string
  name?: string
  data?: unknown
  from?: unknown
  peers?: unknown
  input?: unknown
  local?: boolean
}
type Context = Record<string, object | undefined>

// Everything after boot goes over a private MessageChannel the app hands us,
// so nothing else (another site, a page this frame navigated to) can talk to it.
let port: MessagePort | null = null
const send = (m: Msg) => port?.postMessage({ hatch: 1, ...m })
let seq = 0
const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
const call = <T = unknown>(method: string, ...args: unknown[]): Promise<T> =>
  new Promise((resolve, reject) => {
    const id = ++seq
    waiting.set(id, { resolve: resolve, reject })
    send({ call: method, id, args })
  })

interface Mirror {
  activeNote: string | null
  notes: ({ path: string } & Record<string, unknown>)[]
  editor: { markdown: string; frontmatter: string | null; text: string } | null
  settings: Record<string, unknown>
}
const mirror: Mirror = { activeNote: null, notes: [], editor: null, settings: {} }
const listeners = { note: new Set<(p: string | null) => void>(), editor: new Set<(e: unknown) => void>(), vault: new Set<(e: unknown) => void>() }

let mode = 'main'
let permissions = new Set<string>()
/** The desktop app runs this computer's commands: false on the web */
let localAvailable = false
const commands = new Map<string, () => unknown>()
const statusItems = new Map<string, { text(): string; onClick?(): void }>()
const statusSent = new Map<string, string>()
const renderers = new Map<string, (el: HTMLElement, props?: { arg: string }) => void | (() => void)>()
const tools = new Map<string, (input: unknown) => unknown>()
/** Open live channels in this frame, by name */
const channels = new Map<string, { peers: unknown[]; on: Set<(data: unknown, from: unknown) => void>; onPeers: Set<(peers: unknown[]) => void> }>()

const disposable = (fn: () => void) => ({ dispose: fn })

function refreshStatus() {
  for (const [id, item] of statusItems) {
    let text = ''
    try {
      text = String(item.text() ?? '')
    } catch {}
    if (statusSent.get(id) !== text) {
      statusSent.set(id, text)
      send({ event: 'status', id, text })
    }
  }
}

/** The bits of an Editor plugins use, backed by the mirror. */
function editorFacade() {
  const e = mirror.editor
  if (!e) return null
  return {
    getMarkdown: () => mirror.editor?.markdown ?? '',
    getFrontmatter: () => mirror.editor?.frontmatter ?? null,
    setFrontmatter: (raw: string | null) => call('editor.setFrontmatter', raw),
    setMarkdown: (md: string) => call('editor.setMarkdown', md),
    insertText: (text: string) => call('editor.insertText', text),
    // Read-only stand-in for code that reads view.state.doc.textContent
    view: { state: { doc: { textContent: e.text } } },
  }
}

function makeContext(manifest: Msg) {
  const subscriptions: { dispose(): void }[] = []
  const track = <T extends { dispose(): void }>(d: T) => (subscriptions.push(d), d)
  const main = mode === 'main'
  const ctx: Context = {
    manifest,
    subscriptions,
    settings: {
      get: (k: string, fallback: unknown) => (k in mirror.settings ? mirror.settings[k] : fallback),
      set: (k: string, v: unknown) => {
        mirror.settings[k] = v
        void call('settings.set', k, v)
      },
    },
    workspace: {
      activeNote: () => mirror.activeNote,
      openNote: (p: string) => void call('workspace.openNote', p),
      openLink: (t: string) => call('workspace.openLink', t),
      search: (q: string) => void call('workspace.search', q),
      notify: (m: string, o?: { kind?: string }) => void call('workspace.notify', String(m), o?.kind === 'error' ? 'error' : 'info'),
      onActiveNoteChange: (fn: (p: string | null) => void) => (listeners.note.add(fn), track(disposable(() => listeners.note.delete(fn)))),
    },
  }
  if (permissions.has('vault:read') || permissions.has('vault:write')) {
    ctx.vault = {
      name: manifest.vaultName,
      notes: () => mirror.notes,
      get: (p: string) => mirror.notes.find((n) => n.path === p),
      read: (p: string) => call<string>('vault.read', p),
      readBinary: (p: string) => call<Uint8Array>('vault.readBinary', p),
      search: (q: string, l?: number) => call('vault.search', q, l),
      backlinks: (p: string) => call('vault.backlinks', p),
      resolveLink: (t: string, f?: string) => call('vault.resolveLink', t, f),
      findPath: (p: string) => call('vault.findPath', p),
      attachments: (p: string) => call('vault.attachments', p),
      tags: async () => new Map(await call<[string, number][]>('vault.tags')),
      tree: () => call('vault.tree'),
      on: (fn: (e: unknown) => void) => (listeners.vault.add(fn), track(disposable(() => listeners.vault.delete(fn)))),
    }
  }
  if (permissions.has('vault:write')) {
    ctx.vaultWrite = {
      ...ctx.vault,
      write: (p: string, t: string) => call('vault.write', p, t),
      create: (folder: string, title: string, body?: string) => call<string>('vault.create', folder, title, body),
      removeAttachment: (p: string) => call('vault.removeAttachment', p),
      append: (p: string, t: string) => call('vault.append', p, String(t)),
      // Messages are structured clones, so an undefined value (remove the property) arrives as one
      setProperties: (p: string, props: Record<string, unknown>) => call<string>('vault.setProperties', p, props),
      // Read, change, and write only if nobody wrote in between. Try again if someone did
      update: async (p: string, change: (text: string | null) => string | null) => {
        for (let i = 0; i < 5; i++) {
          const cur = await call<string>('vault.read', p).catch(() => null)
          const next = change(cur)
          if (next === null || next === cur) return cur
          const r = await call<{ ok: boolean; text: string | null }>('vault.writeIf', p, String(next), cur)
          if (r.ok) return r.text
        }
        throw new Error(`"${p}" kept changing while this plugin tried to update it`)
      },
    }
  }
  if (permissions.has('editor')) {
    ctx.editor = {
      active: editorFacade,
      onChange: (fn: (e: unknown) => void) => (listeners.editor.add(fn), track(disposable(() => listeners.editor.delete(fn)))),
      registerExtension: () => {
        throw new Error('Editor extensions are not available to community plugins yet')
      },
    }
  }
  if (permissions.has('ui')) {
    ctx.ui = {
      addCommand: (c: { id: string; title: string; icon?: string; hotkey?: string; run(): unknown }) => {
        if (!main) return disposable(() => {})
        commands.set(c.id, c.run)
        send({ event: 'register', kind: 'command', item: { id: c.id, title: String(c.title), icon: c.icon, hotkey: c.hotkey } })
        return track(disposable(() => (commands.delete(c.id), send({ event: 'unregister', kind: 'command', id: c.id }))))
      },
      addStatusItem: (s: { id: string; priority?: number; title?: string; text(): string; onClick?(): void }) => {
        if (!main) return disposable(() => {})
        statusItems.set(s.id, s)
        send({ event: 'register', kind: 'status', item: { id: s.id, priority: s.priority, title: s.title, clickable: !!s.onClick } })
        refreshStatus()
        return track(disposable(() => (statusItems.delete(s.id), send({ event: 'unregister', kind: 'status', id: s.id }))))
      },
      addPanel: (p: { id: string; title: string; icon?: string; render(el: HTMLElement): void | (() => void) }) => {
        renderers.set(`panel:${p.id}`, p.render)
        if (main) send({ event: 'register', kind: 'panel', item: { id: p.id, title: String(p.title), icon: p.icon } })
        return track(disposable(() => (renderers.delete(`panel:${p.id}`), main && send({ event: 'unregister', kind: 'panel', id: p.id }))))
      },
      addSettingsTab: (t: { id: string; title: string; render(el: HTMLElement): void | (() => void) }) => {
        renderers.set(`settings:${t.id}`, t.render)
        if (main) send({ event: 'register', kind: 'settings', item: { id: t.id, title: String(t.title) } })
        return track(disposable(() => (renderers.delete(`settings:${t.id}`), main && send({ event: 'unregister', kind: 'settings', id: t.id }))))
      },
      addTheme: (theme: unknown) => {
        if (!main) return disposable(() => {})
        send({ event: 'register', kind: 'theme', item: JSON.parse(JSON.stringify(theme)) })
        return track(disposable(() => send({ event: 'unregister', kind: 'theme', id: (theme as { id: string }).id })))
      },
      showPanel: (id: string) => void call('ui.showPanel', id),
      addView: (v: { id: string; title: string; icon?: string; render(el: HTMLElement, props?: { arg: string }): void | (() => void) }) => {
        renderers.set(`view:${v.id}`, v.render)
        if (main) send({ event: 'register', kind: 'view', item: { id: v.id, title: String(v.title), icon: v.icon } })
        return track(disposable(() => (renderers.delete(`view:${v.id}`), main && send({ event: 'unregister', kind: 'view', id: v.id }))))
      },
      openView: (id: string, arg?: string) => void call('ui.openView', id, arg),
    }
  }
  if (permissions.has('live')) {
    ctx.live = {
      channel: (name: string) => {
        const key = String(name)
        const entry = channels.get(key) ?? { peers: [{ id: 'self', name: 'You', self: true }], on: new Set(), onPeers: new Set() }
        if (!channels.has(key)) {
          channels.set(key, entry)
          void call<unknown[]>('live.join', key).then((peers) => {
            entry.peers = peers
            for (const fn of entry.onPeers) fn(peers)
          })
        }
        const ch = {
          send: (data: unknown) => void call('live.send', key, JSON.parse(JSON.stringify(data ?? null))),
          on: (fn: (data: unknown, from: unknown) => void) => (entry.on.add(fn), track(disposable(() => entry.on.delete(fn)))),
          peers: () => entry.peers,
          onPeers: (fn: (peers: unknown[]) => void) => (entry.onPeers.add(fn), track(disposable(() => entry.onPeers.delete(fn)))),
          dispose: () => {
            if (channels.get(key) !== entry) return
            channels.delete(key)
            void call('live.leave', key)
          },
        }
        track(disposable(() => ch.dispose()))
        return ch
      },
    }
  }
  if (permissions.has('agent')) {
    ctx.agent = {
      addTool: (t: { name: string; description: string; parameters: unknown; run(input: unknown): unknown }) => {
        if (!main) return disposable(() => {})
        tools.set(t.name, t.run)
        send({ event: 'register', kind: 'tool', item: { id: t.name, description: String(t.description), parameters: JSON.parse(JSON.stringify(t.parameters)) as unknown } })
        return track(disposable(() => (tools.delete(t.name), send({ event: 'unregister', kind: 'tool', id: t.name }))))
      },
      addInstructions: (text: string) => {
        if (!main) return disposable(() => {})
        const id = `i${++seq}`
        send({ event: 'register', kind: 'instructions', item: { id, text: String(text) } })
        return track(disposable(() => send({ event: 'unregister', kind: 'instructions', id })))
      },
    }
  }
  if (permissions.has('data')) {
    // Sources and actions run here, in the main frame: the app asks, this frame answers (like tools)
    ctx.data = {
      addSource: (src: { name: string; title?: string; description?: string; public?: boolean; read(params: unknown): unknown }) => {
        if (!main) return disposable(() => {})
        const key = `source:${String(src.name)}`
        tools.set(key, (params) => src.read(params))
        send({ event: 'register', kind: 'source', item: { id: String(src.name), title: String(src.title ?? ''), description: String(src.description ?? ''), public: src.public === true } })
        return track(disposable(() => (tools.delete(key), send({ event: 'unregister', kind: 'source', id: String(src.name) }))))
      },
      addAction: (a: { name: string; title: string; confirm?: string; run(params: unknown): unknown }) => {
        if (!main) return disposable(() => {})
        const key = `action:${String(a.name)}`
        tools.set(key, async (params) => (await a.run(params)) ?? 'Done')
        send({ event: 'register', kind: 'action', item: { id: String(a.name), title: String(a.title ?? ''), confirm: String(a.confirm ?? '') } })
        return track(disposable(() => (tools.delete(key), send({ event: 'unregister', kind: 'action', id: String(a.name) }))))
      },
      refresh: () => void call('data.refresh'),
    }
  }
  if (permissions.has('local')) {
    ctx.local = {
      available: localAvailable,
      run: (command: string, args?: Record<string, unknown>) => call('local.run', String(command), JSON.parse(JSON.stringify(args ?? {})) as unknown),
      fetch: (url: string, o?: Record<string, unknown>) => call('local.fetch', String(url), JSON.parse(JSON.stringify(o ?? {})) as unknown),
      hasSecret: (name: string) => call<boolean>('local.hasSecret', String(name)),
    }
  }
  if (permissions.has('site')) {
    // Data only: the app checks each one the way it checks a vault's own file
    ctx.site = {
      addComponent: (c: { name: string; source: string }) => {
        if (!main) return disposable(() => {})
        send({ event: 'register', kind: 'component', item: { id: String(c.name), source: String(c.source) } })
        return track(disposable(() => send({ event: 'unregister', kind: 'component', id: String(c.name) })))
      },
      addLook: (l: { id: string }) => {
        if (!main) return disposable(() => {})
        send({ event: 'register', kind: 'look', item: JSON.parse(JSON.stringify(l)) })
        return track(disposable(() => send({ event: 'unregister', kind: 'look', id: String(l.id) })))
      },
    }
  }
  return ctx
}

let plugin: { activate(ctx: Context): unknown; deactivate?(): void } | null = null

// No peer-to-peer connections: CSP connect-src doesn't cover WebRTC everywhere
for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate']) {
  try {
    Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false })
  } catch {}
}

// Only run when we really are a sandboxed frame (opaque origin) inside the app
const appOrigin = new URL(location.href).origin
const sandboxed = self.origin === 'null' && parent !== self

addEventListener('message', (e: MessageEvent) => {
  if (port || !sandboxed || e.source !== parent || e.origin !== appOrigin) return
  const m = e.data as HostMsg
  if (!m || m.hatch !== 1 || m.event !== 'boot' || !(e.ports[0] instanceof MessagePort)) return
  port = e.ports[0]
  port.onmessage = (ev) => void handle(ev.data as HostMsg)
  void handle(m)
})

async function handle(m: HostMsg) {
  if (!m || m.hatch !== 1) return
  if ('id' in m && ('result' in m || 'error' in m)) {
    const w = waiting.get(Number(m.id))
    waiting.delete(Number(m.id))
    if (m.error) w?.reject(new Error(m.error))
    else w?.resolve(m.result)
    return
  }
  switch (m.event ?? '') {
    case 'boot': {
      mode = m.mode ?? 'main'
      permissions = new Set(m.manifest?.permissions ?? [])
      localAvailable = m.local === true
      Object.assign(mirror, m.mirror)
      applyTheme(m.theme)
      try {
        const url = URL.createObjectURL(new Blob([m.code ?? ''], { type: 'text/javascript' }))
        const mod = (await import(/* @vite-ignore */ url)) as { default?: typeof plugin }
        URL.revokeObjectURL(url)
        plugin = mod.default ?? null
        if (!plugin || typeof plugin.activate !== 'function') throw new Error('main.js must export a plugin as default')
        await plugin.activate(makeContext({ ...m.manifest, vaultName: m.vaultName }))
        if (mode !== 'main') {
          const render = renderers.get(mode)
          const root = document.getElementById('root')!
          // A view fills the main area and scrolls inside itself
          if (mode.startsWith('view:')) document.documentElement.classList.add('is-view')
          if (render) render(root, { arg: m.arg ?? '' })
          else root.textContent = 'This plugin has nothing to show here.'
          // The app gives an opened view the keyboard. If the plugin didn't focus something of its
          // own, its root takes the keys, so a keydown listener on the element render got works
          if (mode.startsWith('view:') && (!document.activeElement || document.activeElement === document.body)) {
            root.tabIndex = -1
            root.focus({ preventScroll: true })
          }
          if (!mode.startsWith('view:')) {
            // The frame grows with its content, so the panel scrolls, not the frame
            const report = () => send({ event: 'height', h: document.documentElement.scrollHeight })
            new ResizeObserver(report).observe(document.body)
            report()
          }
        }
        send({ event: 'ready' })
      } catch (err) {
        send({ event: 'error', message: err instanceof Error ? err.message : String(err) })
      }
      break
    }
    case 'mirror': {
      const before = { note: mirror.activeNote, editor: mirror.editor }
      const next = m.mirror ?? {}
      Object.assign(mirror, next)
      if ('activeNote' in next && before.note !== mirror.activeNote) for (const fn of listeners.note) fn(mirror.activeNote)
      if ('editor' in next && mirror.editor) {
        const ed = editorFacade()
        for (const fn of listeners.editor) fn(ed)
      }
      // Which notes changed isn't sent, so empty lists: "re-read what you need", as VaultEvent says
      if ('notes' in next) for (const fn of listeners.vault) fn({ type: 'reindexed', changed: [], removed: [] })
      refreshStatus()
      break
    }
    case 'command':
      try {
        await commands.get(String(m.id))?.()
      } catch (err) {
        send({ event: 'error', message: err instanceof Error ? err.message : String(err) })
      }
      refreshStatus()
      break
    case 'live': {
      const ch = channels.get(String(m.name))
      if (ch) for (const fn of ch.on) fn(m.data, m.from)
      break
    }
    case 'livePeers': {
      const ch = channels.get(String(m.name))
      if (!ch || !Array.isArray(m.peers)) break
      ch.peers = m.peers
      for (const fn of ch.onPeers) fn(m.peers)
      break
    }
    case 'tool': {
      const run = tools.get(String(m.name))
      try {
        if (!run) throw new Error(`No tool named ${String(m.name)}`)
        const result = await run(m.input ?? {})
        send({ event: 'toolResult', id: m.id, result: JSON.parse(JSON.stringify(result ?? 'Done')) })
      } catch (err) {
        send({ event: 'toolResult', id: m.id, error: err instanceof Error ? err.message : String(err) })
      }
      break
    }
    case 'statusClick':
      statusItems.get(String(m.id))?.onClick?.()
      break
    case 'theme':
      applyTheme(m.theme)
      break
    case 'stop':
      try {
        plugin?.deactivate?.()
      } catch {}
      break
  }
}

/** Panels look native: the app's colours and fonts as CSS variables. */
function applyTheme(vars: Record<string, string> | undefined) {
  if (!vars) return
  const root = document.documentElement
  for (const [k, v] of Object.entries(vars)) {
    if (k === 'color-scheme') root.style.colorScheme = v
    else root.style.setProperty(k, v)
  }
}

if (sandboxed) parent.postMessage({ hatch: 1, event: 'loaded' }, appOrigin === 'null' ? '*' : appOrigin)
