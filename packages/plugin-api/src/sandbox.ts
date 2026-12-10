import { parseThemeObject } from '@hatch/theme'
import type { FrontmatterValue } from '@hatch/markdown'
import type { NoteMeta } from '@hatch/vault'
import { localVault } from './host.ts'
import type { Channel, Disposable, HatchPlugin, Json, PluginContext, PluginManifest } from './types.ts'

/**
 * Runs a community plugin in sandboxed iframes (opaque origin, its own CSP):
 * one hidden "main" frame for commands and status items, plus one frame per
 * open panel or settings tab. The plugin's calls arrive as messages and are
 * carried out with the permission-narrowed context the host built for it, so
 * the manifest still decides what it can do. It can't reach the app's DOM,
 * storage, sync keys or account token, and it has no network unless it asked.
 */

type Msg = Record<string, unknown>
/** A value from a frame as text */
const text = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : (JSON.stringify(v) ?? ''))
/**
 * Whether a value from a frame is plain JSON (no cycles, BigInts or other objects) of
 * about `max` characters or less, found without walking past that: a huge or deep object
 * stops early instead of tying up the app
 */
export function smallJson(v: unknown, max: number): boolean {
  let left = max
  const walk = (x: unknown, depth: number): boolean => {
    if (--left < 0 || depth > 12) return false
    if (x === null || typeof x === 'boolean') return true
    if (typeof x === 'number') return Number.isFinite(x)
    if (typeof x === 'string') return (left -= x.length) >= 0
    if (typeof x !== 'object') return false
    if (Array.isArray(x)) return x.every((y) => walk(y, depth + 1))
    if (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) return false
    for (const k in x) if (!Object.hasOwn(x, k) || (left -= k.length) < 0 || !walk((x as Record<string, unknown>)[k], depth + 1)) return false
    return true
  }
  return walk(v, 0)
}

/** What a frame registers, after register() cleans it */
interface Item {
  id: string
  title: string
  icon: string | undefined
  priority: number
  clickable: boolean
  hotkey: string | undefined
}

/** Properties sent by a frame: plain YAML values only (text, numbers, true or false, null, lists of them). Undefined removes one */
const property = (v: unknown, depth = 0): FrontmatterValue => {
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v
  if (Array.isArray(v) && depth < 4 && v.length <= 1000) return v.map((x) => property(x, depth + 1))
  throw new Error('A property is text, a number, true or false, null, or a list of those')
}
const properties = (raw: unknown): Record<string, FrontmatterValue | undefined> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('setProperties takes an object, like { status: "done" }')
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > 100) throw new Error('setProperties changes 100 properties at most')
  return Object.fromEntries(entries.map(([k, v]) => [k, v === undefined ? undefined : property(v)]))
}

const strip = (n: NoteMeta) => ({
  path: n.path,
  name: n.name,
  title: n.title,
  folder: n.folder,
  frontmatter: n.frontmatter,
  tags: n.tags,
  headings: n.headings,
  links: n.links,
  embeds: n.embeds,
  mtime: n.mtime,
  size: n.size,
})

/** CSS variables the frame needs to look like the app. */
function themeVars(): Record<string, string> {
  const out: Record<string, string> = {}
  const style = document.documentElement.style
  for (let i = 0; i < style.length; i++) {
    const k = style[i]!
    if (k.startsWith('--h-')) out[k] = style.getPropertyValue(k)
  }
  const cs = getComputedStyle(document.documentElement)
  out['--h-font-ui'] = cs.getPropertyValue('--h-font-ui')
  out['color-scheme'] = document.documentElement.style.colorScheme || cs.colorScheme
  return out
}

function holder(): HTMLElement {
  let el = document.getElementById('h-plugin-frames')
  if (!el) {
    el = document.createElement('div')
    el.id = 'h-plugin-frames'
    el.hidden = true
    document.body.append(el)
  }
  return el
}

// Next to index.html. From the app's root, since on the web the page's own address is a note's path
const FRAME = `${import.meta.env.BASE_URL}plugin-frame`

/**
 * Wrap community plugin code so it runs in a sandboxed iframe. It talks to the app by
 * messages only, and the app does just the requests the manifest's permissions allow.
 *
 * @param manifest The plugin's manifest, which decides what the sandbox may ask for
 * @param code The plugin's `main.js` source
 * @param base Folder that serves the sandbox page
 */
export function createSandboxedPlugin(manifest: PluginManifest, code: string, base = FRAME): HatchPlugin {
  let stop: (() => void) | null = null
  return {
    manifest,
    activate(ctx: PluginContext) {
      return new Promise<void>((resolve, reject) => {
        type Frame = { frame: HTMLIFrameElement; mode: string; port: MessagePort | null; booted: boolean; arg: string; channels: Map<string, Channel> }
        const frames = new Map<Window, Frame>()
        const canSeeNotes = !!(ctx.vault || ctx.editor)
        const owned = new Map<string, Disposable>()
        const statusText = new Map<string, string>()
        const statusItems = new Map<string, Item>()
        let settled = false
        const SETTINGS = '__sandbox'
        const bag = () => ctx.settings.get<Record<string, unknown>>(SETTINGS, {})

        const mirror = (): Msg => ({
          // Which note is open is only shared with plugins that can read notes
          activeNote: canSeeNotes ? ctx.workspace.activeNote() : null,
          notes: ctx.vault ? ctx.vault.notes().map(strip) : [],
          editor: editorMirror(),
          settings: bag(),
        })
        const editorMirror = () => {
          const ed = ctx.editor?.active()
          return ed ? { markdown: ed.getMarkdown(), frontmatter: ed.getFrontmatter(), text: ed.view.state.doc.textContent } : null
        }
        const post = (f: Frame | undefined, m: Msg) => f?.port?.postMessage({ hatch: 1, ...m })
        const broadcast = (m: Msg) => {
          for (const f of frames.values()) post(f, m)
        }
        const mainFrame = () => [...frames.values()].find((f) => f.mode === 'main')

        const open = (mode: string, into: HTMLElement, arg = '') => {
          const f = document.createElement('iframe')
          // allow-scripts without allow-same-origin: an opaque origin, cut off from the app
          f.setAttribute('sandbox', 'allow-scripts')
          f.src = `${base}${manifest.permissions.includes('network') ? '-net' : ''}.html`
          f.title = `${manifest.name}${mode === 'main' ? '' : ` ${mode.split(':')[0]}`}`
          f.className = mode.startsWith('view:') ? 'h-plugin-frame is-view' : 'h-plugin-frame'
          if (mode === 'main') f.setAttribute('aria-hidden', 'true')
          into.append(f)
          const w = f.contentWindow!
          frames.set(w, { frame: f, mode, port: null, booted: false, arg, channels: new Map() })
          return f
        }
        const close = (f: HTMLIFrameElement) => {
          for (const [w, info] of frames)
            if (info.frame === f) {
              info.port?.close()
              for (const ch of info.channels.values()) ch.dispose()
              info.channels.clear()
              frames.delete(w)
            }
          f.remove()
        }

        let lastOpen = 0
        // Arguments come from the frame: untrusted, so each is coerced to what the call takes
        const calls: Record<string, (...a: unknown[]) => unknown> = {
          'settings.set': (k: unknown, v: unknown) => ctx.settings.set(SETTINGS, { ...bag(), [String(k)]: v }),
          'workspace.openNote': (p: unknown) => ctx.workspace.openNote(String(p)),
          // Following a link to a missing note creates it, so that needs vault:write
          'workspace.openLink': (t: unknown) => {
            if (!ctx.vaultWrite && !ctx.vault?.resolveLink(String(t))) throw new Error('This plugin does not have permission to create notes')
            return ctx.workspace.openLink(String(t))
          },
          'workspace.search': (q: unknown) => ctx.workspace.search(String(q)),
          'workspace.notify': (m: unknown, kind: unknown) => ctx.workspace.notify(`${manifest.name}: ${String(m).slice(0, 300)}`, { kind: kind === 'error' ? 'error' : 'info' }),
          'ui.showPanel': (id: unknown) => ctx.ui?.showPanel(String(id)),
          'ui.openView': (id: unknown, arg?: unknown) => {
            // Opening a screen is something a person asked for: not more than once a second, so a plugin can't take over navigation
            if (Date.now() - lastOpen < 1000) return
            lastOpen = Date.now()
            ctx.ui?.openView(String(id), arg === undefined ? undefined : text(arg).slice(0, 400))
          },
          'data.refresh': () => need(ctx.data).refresh(),
          // This computer: the desktop's main process checks each call against the manifest on disk
          'local.run': (c: unknown, a: unknown) =>
            need(ctx.local).run(text(c), a && typeof a === 'object' && !Array.isArray(a) ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, text(v)])) : {}),
          'local.fetch': (u: unknown, o: unknown) => {
            const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>
            const headers = r.headers && typeof r.headers === 'object' && !Array.isArray(r.headers) ? Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, text(v)])) : undefined
            return need(ctx.local).fetch(text(u), {
              ...(r.secret === undefined ? {} : { secret: text(r.secret) }),
              ...(r.method === undefined ? {} : { method: text(r.method) }),
              ...(r.body === undefined ? {} : { body: text(r.body) }),
              ...(headers ? { headers } : {}),
            })
          },
          'local.hasSecret': (n: unknown) => need(ctx.local).hasSecret(text(n)),
          'vault.append': (p: unknown, t: unknown) => need(ctx.vaultWrite).append(String(p), String(t)),
          // update() takes a function, which can't cross into the app: the frame reads, changes and
          // writes only if the note still says what it read, and tries again if not
          'vault.writeIf': async (p: unknown, next: unknown, expected: unknown) => {
            let ok = false
            const after = await need(ctx.vaultWrite).update(String(p), (cur) => {
              ok = cur === (expected === null ? null : text(expected))
              return ok ? text(next) : null
            })
            return { ok, text: after }
          },
          'vault.setProperties': (p: unknown, props: unknown) => need(ctx.vaultWrite).setProperties(String(p), properties(props)),
          'vault.read': (p: unknown) => need(ctx.vault).read(String(p)),
          'vault.readBinary': (p: unknown) => need(ctx.vault).readBinary(String(p)),
          'vault.search': (q: unknown, l?: unknown) =>
            localVault(need(ctx.vault))
              .search(String(q), l === undefined ? undefined : Number(l))
              .map((h) => ({ ...h })),
          'vault.backlinks': (p: unknown) =>
            localVault(need(ctx.vault))
              .backlinks(String(p))
              .map((b) => ({ note: strip(b.note), count: b.count })),
          'vault.resolveLink': (t: unknown, f?: unknown) => localVault(need(ctx.vault)).resolveLink(String(t), f === undefined ? undefined : text(f)),
          'vault.findPath': (p: unknown) => localVault(need(ctx.vault)).findPath(String(p)),
          'vault.attachments': (p: unknown) => localVault(need(ctx.vault)).attachments(String(p)),
          'vault.tags': () => [...localVault(need(ctx.vault)).tags()],
          'vault.tree': () => localVault(need(ctx.vault)).tree(),
          'vault.write': (p: unknown, t: unknown) => need(ctx.vaultWrite).write(String(p), String(t)),
          'vault.create': (f: unknown, t: unknown, b?: unknown) => need(ctx.vaultWrite).create(String(f), String(t), b === undefined ? undefined : text(b)),
          'vault.removeAttachment': (p: unknown) => need(ctx.vaultWrite).removeAttachment(String(p)),
          'editor.setFrontmatter': (raw: unknown) =>
            need(ctx.editor)
              .active()
              ?.setFrontmatter(raw === null ? null : text(raw)),
          'editor.setMarkdown': (md: unknown) => need(ctx.editor).active()?.setMarkdown(String(md), { keepHistory: true }),
          'editor.insertText': (text: unknown) => {
            const view = need(ctx.editor).active()?.view
            if (view) view.dispatch(view.state.tr.insertText(String(text)).scrollIntoView())
          },
        }

        const short = (v: unknown, n = 80) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : '')
        const registered = () => owned.size
        const register = (kind: string, raw: Msg) => {
          // Everything from the frame is untrusted: plain short strings only
          const hotkey = typeof raw.hotkey === 'string' && /^(Mod|Alt|Ctrl|Meta)(-(Shift|Alt|Mod|Ctrl))*-[A-Za-z0-9,./;'[\]=-]$/.test(raw.hotkey) ? raw.hotkey : undefined
          const item: Item = { id: short(raw.id, 64), title: short(raw.title), icon: short(raw.icon, 16) || undefined, priority: Number(raw.priority) || 100, clickable: !!raw.clickable, hotkey }
          if (!item.id || (!owned.has(`${kind}:${item.id}`) && registered() >= 50)) return
          const key = `${kind}:${item.id}`
          owned.get(key)?.dispose()
          let d: Disposable | undefined
          if (kind === 'command') {
            d = ctx.ui?.addCommand({ id: item.id, title: item.title || item.id, icon: item.icon, hotkey: item.hotkey, run: () => post(mainFrame(), { event: 'command', id: item.id }) })
          } else if (kind === 'status') {
            statusItems.set(String(item.id), item)
            d = ctx.ui?.addStatusItem({
              id: String(item.id),
              priority: Number(item.priority ?? 100),
              title: item.title || undefined,
              text: () => statusText.get(item.id) ?? '',
              ...(item.clickable ? { onClick: () => post(mainFrame(), { event: 'statusClick', id: item.id }) } : {}),
            })
          } else if (kind === 'panel' || kind === 'settings') {
            const render = (el: HTMLElement) => {
              const f = open(`${kind}:${item.id}`, el)
              return () => close(f)
            }
            d =
              kind === 'panel'
                ? ctx.ui?.addPanel({ id: item.id, title: item.title || manifest.name, icon: item.icon, render })
                : ctx.ui?.addSettingsTab({ id: item.id, title: item.title || manifest.name, render })
          } else if (kind === 'view' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id)) {
            d = ctx.ui?.addView({
              id: item.id,
              title: item.title || manifest.name,
              icon: item.icon,
              render: (el, { arg }) => {
                const f = open(`view:${item.id}`, el, arg)
                return () => close(f)
              },
            })
          } else if (kind === 'tool' && /^[a-z][a-z0-9_]{0,47}$/.test(item.id) && raw.parameters && typeof raw.parameters === 'object' && smallJson(raw.parameters, 16_000)) {
            const parameters = JSON.parse(JSON.stringify(raw.parameters)) as { type: 'object'; properties: Record<string, Json>; required?: string[] }
            d = ctx.agent?.addTool({
              name: item.id,
              description: short(raw.description, 1000),
              parameters: { ...parameters, type: 'object', properties: parameters.properties ?? {} },
              run: (input) => runTool(item.id, input),
            })
          } else if (kind === 'source' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id)) {
            // Read in the main frame, like a tool: the app asks, the frame answers
            d = ctx.data?.addSource({
              name: item.id,
              title: item.title || undefined,
              description: short(raw.description, 500) || undefined,
              public: raw.public === true,
              read: (params) => runTool(`source:${item.id}`, params),
            })
          } else if (kind === 'action' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id)) {
            d = ctx.data?.addAction({
              name: item.id,
              title: item.title || item.id,
              ...(short(raw.confirm, 300) ? { confirm: short(raw.confirm, 300) } : {}),
              run: async (params) => {
                await runTool(`action:${item.id}`, params)
              },
            })
          } else if (kind === 'instructions' && typeof raw.text === 'string') {
            d = ctx.agent?.addInstructions(raw.text.slice(0, 2000))
          } else if (kind === 'theme' && smallJson(raw, 32_000)) {
            // Same checks as a theme file: known tokens, plain colours only
            const theme = parseThemeObject(raw)
            d = ctx.ui?.addTheme({ ...theme, name: short(theme.name, 60) || theme.id, ...(theme.author ? { author: short(theme.author, 60) } : {}) })
          } else if (kind === 'component' && typeof raw.source === 'string' && raw.source.length <= 32_000 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(item.id)) {
            // The YAML is checked like a component file when the app reads it: nothing in it runs
            d = ctx.site?.addComponent({ name: item.id, source: raw.source })
          } else if (
            kind === 'look' &&
            /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.id) &&
            item.id.length <= 40 &&
            raw.style &&
            typeof raw.style === 'object' &&
            !Array.isArray(raw.style) &&
            smallJson(raw.style, 16_000)
          ) {
            // Settings are checked like a saved template's before any site uses them
            d = ctx.site?.addLook({
              id: item.id,
              name: short(raw.name, 40) || item.id,
              ...(short(raw.help, 120) ? { help: short(raw.help, 120) } : {}),
              ...(short(raw.base, 20) ? { base: short(raw.base, 20) } : {}),
              style: JSON.parse(JSON.stringify(raw.style)) as Record<string, unknown>,
            })
          }
          if (d) owned.set(key, d)
        }

        // The only window message we take: "loaded". Each frame gets a private port at boot.
        const onWindowMessage = (e: MessageEvent) => {
          const info = frames.get(e.source as Window)
          const m = e.data as Msg
          if (!info || !m || m.hatch !== 1 || m.event !== 'loaded') return
          if (info.booted) {
            // It navigated itself (to another frame page or elsewhere): stop it
            close(info.frame)
            if (info.mode === 'main') {
              if (!settled) {
                settled = true
                reject(new Error('The plugin tried to reload itself and was stopped'))
              } else ctx.workspace.notify(`${manifest.name} tried to reload itself and was stopped. Turn it off in Settings.`, { kind: 'error' })
            }
            return
          }
          info.booted = true
          const channel = new MessageChannel()
          info.port = channel.port1
          info.port.onmessage = (ev) => void onMessage(info, ev.data as Msg)
          ;(e.source as Window).postMessage(
            { hatch: 1, event: 'boot', mode: info.mode, arg: info.arg, manifest, code, mirror: mirror(), theme: themeVars(), vaultName: ctx.vault?.name ?? '', local: !!ctx.local?.available },
            '*',
            [channel.port2],
          )
          // A view is a screen the person just opened: its keys go to it, like a note's go to the editor,
          // unless they're already typing in a field somewhere else
          if (info.mode.startsWith('view:') && info.frame.isConnected) {
            const a = document.activeElement as HTMLElement | null
            const typing = !!a && a.isConnected && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))
            if (!typing) info.frame.focus({ preventScroll: true })
          }
        }

        // Live channels belong to the frame that opened them, and close with it
        const liveCalls: Record<string, (f: Frame, ...a: unknown[]) => unknown> = {
          'live.join': (f, raw: unknown) => {
            const name = String(raw)
            if (f.channels.has(name)) return need(f.channels.get(name)).peers()
            if (f.channels.size >= 10) throw new Error('A plugin frame can have 10 channels open at most')
            const ch = need(ctx.live).channel(name)
            f.channels.set(name, ch)
            ch.on((data, from) => post(f, { event: 'live', name, data, from }))
            ch.onPeers((peers) => post(f, { event: 'livePeers', name, peers }))
            return ch.peers()
          },
          'live.send': (f, name: unknown, data: unknown) => {
            if (smallJson(data, 16 * 1024)) f.channels.get(String(name))?.send(data as Json)
          },
          'live.leave': (f, name: unknown) => {
            f.channels.get(String(name))?.dispose()
            f.channels.delete(String(name))
          },
        }

        // Agent tools run in the main frame: the app asks, the frame answers
        let toolSeq = 0
        const toolWaits = new Map<number, { resolve(v: Json): void; reject(e: Error): void; source: boolean }>()
        const runTool = (name: string, input: unknown) =>
          new Promise<Json>((resolve, reject) => {
            const id = ++toolSeq
            const timer = setTimeout(() => {
              toolWaits.delete(id)
              reject(new Error(`${manifest.name} took too long to answer`))
            }, 60_000)
            toolWaits.set(id, {
              source: name.startsWith('source:'),
              resolve: (v) => {
                clearTimeout(timer)
                resolve(v)
              },
              reject: (e) => {
                clearTimeout(timer)
                reject(e)
              },
            })
            post(mainFrame(), { event: 'tool', id, name, input })
          })

        const onMessage = async (info: Frame, m: Msg) => {
          if (!m || m.hatch !== 1) return
          const w = info
          if (typeof m.call === 'string' && Object.hasOwn(liveCalls, m.call)) {
            try {
              post(w, { id: m.id, result: await liveCalls[m.call]!(info, ...(Array.isArray(m.args) ? (m.args as unknown[]) : [])) })
            } catch (err) {
              post(w, { id: m.id, error: err instanceof Error ? err.message : String(err) })
            }
            return
          }
          if (m.call) {
            const fn = typeof m.call === 'string' ? calls[m.call] : undefined
            try {
              if (!fn) throw new Error(`Unknown call ${short(m.call)}`)
              post(w, { id: m.id, result: await fn(...(Array.isArray(m.args) ? (m.args as unknown[]) : [])) })
            } catch (err) {
              post(w, { id: m.id, error: err instanceof Error ? err.message : String(err) })
            }
            return
          }
          switch (m.event) {
            case 'ready':
              if (info.mode === 'main' && !settled) {
                settled = true
                resolve()
              }
              break
            case 'error':
              if (info.mode === 'main' && !settled) {
                settled = true
                reject(new Error(String(m.message)))
              } else ctx.workspace.notify(`${manifest.name}: ${String(m.message).slice(0, 200)}`, { kind: 'error' })
              break
            case 'toolResult': {
              const wait = info.mode === 'main' ? toolWaits.get(Number(m.id)) : undefined
              if (!wait) break
              toolWaits.delete(Number(m.id))
              if (typeof m.error === 'string') wait.reject(new Error(m.error.slice(0, 2000)))
              // A source may answer up to 128 KB (SOURCE_LIMITS), a tool 64 KB
              else if (smallJson(m.result, wait.source ? 128 * 1024 : 64_000)) wait.resolve(m.result as Json)
              else if (wait.source) wait.reject(new Error('the answer is bigger than 128 KB'))
              else wait.resolve('The tool answered with something too big to pass on')
              break
            }
            case 'height':
              if (info.mode !== 'main' && !info.mode.startsWith('view:')) info.frame.style.height = `${Math.min(4000, Math.max(80, Number(m.h) || 0))}px`
              break
            case 'register':
              if (info.mode !== 'main') break
              try {
                register(String(m.kind), (m.item ?? {}) as Msg)
              } catch {
                // Something a check couldn't read (a theme that isn't JSON, say): left out, like any bad registration
              }
              break
            case 'unregister':
              if (info.mode === 'main') {
                owned.get(`${text(m.kind)}:${text(m.id)}`)?.dispose()
                owned.delete(`${text(m.kind)}:${text(m.id)}`)
              }
              break
            case 'status': {
              const id = String(m.id)
              const text = String(m.text).slice(0, 120)
              if (statusText.get(id) === text) break
              statusText.set(id, text)
              // Re-register so the status bar notices the new text
              const item = statusItems.get(id)
              if (item && info.mode === 'main') register('status', { ...item })
              break
            }
          }
        }
        addEventListener('message', onWindowMessage)

        // Keep the mirrors fresh
        let t: ReturnType<typeof setTimeout> | null = null
        const soon = (part: () => Msg, ms = 150) => {
          if (t) clearTimeout(t)
          t = setTimeout(() => broadcast({ event: 'mirror', mirror: part() }), ms)
        }
        const subs: Disposable[] = canSeeNotes
          ? [ctx.workspace.onActiveNoteChange(() => broadcast({ event: 'mirror', mirror: { activeNote: ctx.workspace.activeNote(), editor: editorMirror() } }))]
          : []
        if (ctx.editor) subs.push(ctx.editor.onChange(() => soon(() => ({ editor: editorMirror() }))))
        if (ctx.vault) subs.push(ctx.vault.on(() => soon(() => ({ notes: ctx.vault!.notes().map(strip) }), 300)))
        const themeObserver = new MutationObserver(() => broadcast({ event: 'theme', theme: themeVars() }))
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })

        open('main', holder())
        const timeout = setTimeout(() => !settled && ((settled = true), reject(new Error('The plugin took too long to start'))), 10_000)

        stop = () => {
          clearTimeout(timeout)
          broadcast({ event: 'stop' })
          removeEventListener('message', onWindowMessage)
          themeObserver.disconnect()
          for (const s of subs) s.dispose()
          for (const d of owned.values()) d.dispose()
          owned.clear()
          for (const w of toolWaits.values()) w.reject(new Error(`${manifest.name} was turned off`))
          toolWaits.clear()
          for (const { frame } of [...frames.values()]) close(frame)
        }
        ctx.subscriptions.push({ dispose: () => stop?.() })
      })
    },
    deactivate() {
      stop?.()
      stop = null
    },
  }
}

function need<T>(x: T | undefined): T {
  if (!x) throw new Error('This plugin does not have permission for that')
  return x
}
