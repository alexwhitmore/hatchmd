import { app, type IpcMainInvokeEvent, safeStorage, type WebContents } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AgentManager } from '@hatch/ai/node'

/**
 * The parts of the chat that need the computer itself:
 *
 * - Local agents. Each is the person's own install (Claude Code, Codex,
 *   Gemini CLI), started as a child process in the vault folder and spoken to
 *   over the Agent Client Protocol. It uses its own stored sign-in. Hatch
 *   never reads, stores or passes on a sign-in token, and never runs a login.
 * - API keys, kept with the system keychain (safeStorage). They are in
 *   Hatch's own data folder, never in a vault, and never logged. On Linux
 *   without a keychain, safeStorage falls back to a fixed password
 *   (basic_text), which protects nothing: there a key is kept in memory until
 *   Hatch closes, and never written to disk.
 */

type Handle = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R> | R, event?: (e: IpcMainInvokeEvent) => void) => void

const keysPath = () => join(app.getPath('userData'), 'ai-keys.json')
const NAME = /^[\w:.-]{1,64}$/

function readKeys(): Record<string, string> {
  try {
    const all: unknown = JSON.parse(readFileSync(keysPath(), 'utf8'))
    return all && typeof all === 'object' ? (all as Record<string, string>) : {}
  } catch {
    return {}
  }
}
function writeKeys(all: Record<string, string>) {
  writeFileSync(keysPath(), JSON.stringify(all), { mode: 0o600 })
}

export function registerAi(handle: Handle, isOpenVault: (path: string) => boolean): { stop(): void } {
  // Hatch's own MCP server, read-only: agents get its search and its component guide,
  // and still can't change a note without the person seeing it
  // In a packaged build it is unpacked next to app.asar (electron-builder asarUnpack): plain Node can't read inside the archive
  const mcp = join(__dirname, 'mcp.cjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
  const manager = new AgentManager({
    allowVault: isOpenVault,
    mcpServers: (vault) => (existsSync(mcp) ? [{ name: 'hatch', command: process.execPath, args: [mcp, vault, '--read-only'], env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }] }] : []),
  })
  /** The window each session belongs to: its events go there and nowhere else */
  const owners = new Map<string, WebContents>()
  /** Events from a session that is still starting (session/new can already ask for a file), sent once its window is known */
  const early = new Map<string, unknown[]>()
  const forget = (session: string) => {
    owners.delete(session)
    early.delete(session)
  }
  manager.onEvent((session, event) => {
    const to = owners.get(session)
    if (to && !to.isDestroyed()) to.send('ai:event', session, event)
    else if (!to) early.set(session, [...(early.get(session) ?? []), event])
    if (event.type === 'exit') forget(session)
  })
  /** A window that closes or reloads takes its agents with it: nothing else would ever close them */
  const watched = new WeakSet<WebContents>()
  const closeFor = (to: WebContents) => {
    for (const [s, w] of owners) {
      if (w !== to) continue
      forget(s)
      void manager.close(s)
    }
  }
  const watch = (to: WebContents) => {
    if (watched.has(to)) return
    watched.add(to)
    to.once('destroyed', () => closeFor(to))
    to.on('render-process-gone', () => closeFor(to))
    to.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) closeFor(to)
    })
  }

  let sender: WebContents | null = null
  const from = (e: IpcMainInvokeEvent) => {
    sender = e.sender
  }
  handle('ai:agents', () => manager.agents())
  handle(
    'ai:start',
    async (agent: string, vault: string) => {
      const to = sender
      const r = await manager.start(String(agent), vault)
      if (!r.ok) return r
      if (!to || to.isDestroyed()) {
        forget(r.session)
        void manager.close(r.session)
        return r
      }
      owners.set(r.session, to)
      watch(to)
      const waiting = early.get(r.session) ?? []
      early.delete(r.session)
      // After this reply reaches the window, so it knows the session when they arrive
      setImmediate(() => {
        for (const ev of waiting) if (!to.isDestroyed()) to.send('ai:event', r.session, ev)
      })
      return r
    },
    from,
  )
  handle('ai:prompt', (session: string, text: string) => manager.prompt(String(session), String(text)))
  handle('ai:cancel', (session: string) => manager.cancel(String(session)))
  handle('ai:permission', (session: string, id: string, option: string | null) => manager.permission(String(session), String(id), typeof option === 'string' ? option : null))
  handle('ai:fsReply', (session: string, id: string, result: { content?: string; error?: string }) => manager.fsReply(String(session), String(id), result ?? {}))
  handle('ai:close', (session: string) => {
    forget(String(session))
    return manager.close(String(session))
  })

  /** Linux without a keychain: what safeStorage would write could be read by anything */
  const weak = () => process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'
  const session = new Map<string, string>()
  handle('ai:key:where', () => (weak() ? 'session' : 'keychain'))
  const seal = async (value: string) => (await safeStorage.encryptStringAsync(value)).toString('base64')
  handle('ai:key:get', async (name: string) => {
    if (weak()) return session.get(name) ?? null
    const stored = NAME.test(name) ? readKeys()[name] : undefined
    if (!stored || !(await safeStorage.isAsyncEncryptionAvailable())) return null
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(stored, 'base64'))
      // The keychain moved to a newer key: store this one under it
      if (shouldReEncrypt) writeKeys({ ...readKeys(), [name]: await seal(result) })
      return result
    } catch {
      return null
    }
  })
  handle('ai:key:set', async (name: string, value: string) => {
    if (!NAME.test(name) || typeof value !== 'string' || !value || value.length > 4000) throw new Error('That key cannot be saved.')
    if (weak()) return void session.set(name, value)
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('This computer has no keychain Hatch can use, so the key was not saved.')
    const sealed = await seal(value)
    writeKeys({ ...readKeys(), [name]: sealed })
  })
  handle('ai:key:remove', (name: string) => {
    session.delete(name)
    const all = readKeys()
    delete all[name]
    writeKeys(all)
  })

  return { stop: () => manager.closeAll() }
}
