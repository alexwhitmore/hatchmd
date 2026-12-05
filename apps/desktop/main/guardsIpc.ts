import type { IpcMainInvokeEvent } from 'electron'
import { chmod, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type Guard, guardCommand, guardOutcomes, guardScript, nodeWrapper, normalFolder, type Outbound, type ReadGuard, readGuardLog, type Session, validCommand, withGuardHook } from '@hatch/sessions'
import type { SessionLibrary } from '@hatch/sessions/node'
import type { Handle } from './sessions.ts'

/**
 * Guards: commands agents are stopped from running, whole reads of big
 * files, and the outbound check on text agents send out. One PreToolUse
 * hook in each Claude Code account, and in Codex's hooks file, runs `hatch-guard.js`, which holds all of
 * them. Turning one on asks first; turning one off needs no dialog, and with
 * the last one off the hook comes out too.
 */
export function registerGuards(ctx: {
  handle: Handle
  from: (e: IpcMainInvokeEvent) => void
  dir: string
  claudeHere: () => Promise<string[]>
  /** Codex's hooks file, when Codex is on this computer */
  codexHooks: () => Promise<string[]>
  tilde: (p: string) => string
  confirm: (message: string, detail: string, ok: string) => Promise<boolean>
  changed: () => void
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
  writeIfSame: (path: string, before: string, after: string) => Promise<void>
  library: () => Promise<SessionLibrary>
}) {
  const { handle, from, dir, claudeHere, codexHooks, tilde, confirm, changed, readOr, writeAtomic, writeIfSame, library } = ctx

  const guardsFile = join(dir, 'guards.json')
  const guardPath = join(dir, 'hatch-guard.sh')
  const guardJs = join(dir, 'hatch-guard.js')
  const guardLog = join(dir, 'guards.jsonl')
  const readGuardFile = join(dir, 'read-guard.json')
  const readGuard = async (): Promise<ReadGuard | undefined> => {
    try {
      const max = (JSON.parse((await readOr(readGuardFile)) ?? '{}') as { max?: unknown }).max
      return typeof max === 'number' && max >= 10_000 && max <= 10_000_000 ? { max } : undefined
    } catch {
      return undefined
    }
  }
  const outboundFile = join(dir, 'outbound.json')
  const readOutbound = async (): Promise<Outbound | undefined> => {
    try {
      const v = JSON.parse((await readOr(outboundFile)) ?? '{}') as Partial<Outbound>
      if (!Array.isArray(v.phrases) || typeof v.secrets !== 'boolean') return undefined
      const phrases = v.phrases.filter((p): p is string => typeof p === 'string' && !!p.trim()).slice(0, 50)
      if (!phrases.length && !v.secrets) return undefined
      return { phrases, secrets: v.secrets, ...(typeof v.folder === 'string' && v.folder ? { folder: v.folder } : {}) }
    } catch {
      return undefined
    }
  }
  /** Codex runs a new hook only once the person trusts it */
  const trust = (changes: { file: string }[]) => (changes.some((c) => c.file.endsWith('hooks.json')) ? ' Codex asks you to trust new hooks in /hooks before they run.' : '')
  const readGuards = async (): Promise<Guard[]> => {
    try {
      const v: unknown = JSON.parse((await readOr(guardsFile)) ?? '[]')
      return Array.isArray(v) ? (v as Guard[]).filter((g) => g && typeof g.id === 'string' && typeof g.command === 'string' && typeof g.why === 'string' && validCommand(g.command) && (g.folder === undefined || typeof g.folder === 'string')) : []
    } catch {
      return []
    }
  }
  /** Each script is written whole and then swapped in, so a hook that runs meanwhile never reads half of one */
  const writeScripts = async (list: Guard[], read?: ReadGuard, out?: Outbound) => {
    await mkdir(dir, { recursive: true })
    for (const [path, text, mode] of [[guardJs, guardScript(list, guardLog, read, out), 0o644], [guardPath, nodeWrapper(process.execPath, guardJs), 0o755]] as const) {
      if ((await readOr(path)) !== text) await writeAtomic(path, text)
      await chmod(path, mode)
    }
  }
  /** Each Claude Code account's settings, and Codex's hooks file, with the guard hook in (or out), where that changes the file */
  const guardChanges = async (on: boolean) => {
    const out: { file: string; before: string; after: string }[] = []
    const codex = await codexHooks()
    for (const file of [...(await claudeHere()).map((d) => join(d, 'settings.json')), ...codex]) {
      const before = (await readOr(file)) ?? ''
      let after = before
      try {
        after = withGuardHook(before, on ? guardCommand(guardPath) : null)
      } catch (e) {
        // A Codex hooks file that isn't JSON is left alone, so Claude Code is still guarded
        if (!codex.includes(file)) throw e
      }
      if (after !== before) out.push({ file, before, after })
    }
    return out
  }
  handle('sessions:guards', async () => {
    const list = await readGuards()
    // A newer Hatch may write the scripts differently, or live somewhere else now
    const read = await readGuard()
    const out = await readOutbound()
    if (list.length || read || out) await writeScripts(list, read, out)
    // How often each stopped an agent this week, and how often the person then said to go ahead anyway: a guard that fires on the wrong things shows
    const since = Date.now() - 7 * 86_400_000
    const blocks = readGuardLog((await readOr(guardLog)) ?? '').filter((b) => b.at >= since)
    const counts = new Map<string, number>()
    for (const b of blocks) {
      // A second try let through counts apart: a likely false alarm
      const k = b.pass ? `${b.guard}:pass` : b.guard
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    // The last 50 stops are checked against what the person said next
    const recent = blocks.filter((b) => !b.pass).slice(-50)
    const l = recent.length ? await library() : null
    const sessions: Session[] = []
    for (const id of new Set(recent.map((b) => b.session))) {
      // Claude Code and Codex both run the hook, and say only the session's own id
      const s = (await l?.get(`claude:${id}`)) ?? (await l?.get(`codex:${id}`))
      if (s) sessions.push(s)
    }
    const outcomes = guardOutcomes(recent, sessions)
    const overridden = (id: string) => outcomes.get(id)?.overridden ?? 0
    // Accounts without the hook (added later, or edited by hand): their agents aren't guarded
    const missing = list.length || read || out ? (await guardChanges(true)).map((c) => tilde(dirname(c.file))) : []
    return {
      list: list.map((g) => ({ ...g, stopped: counts.get(g.id) ?? 0, overridden: overridden(g.id) })),
      missing,
      ...(read ? { readMax: read.max } : {}),
      readStopped: counts.get('read') ?? 0,
      readOverridden: overridden('read'),
      ...(out ? { outbound: out } : {}),
      outboundStopped: counts.get('outbound') ?? 0,
      outboundPassed: counts.get('outbound:pass') ?? 0,
      outboundOverridden: overridden('outbound'),
    }
  })
  handle(
    'sessions:guards:add',
    async (guard: unknown) => {
      if (process.platform === 'win32') throw new Error('Guards need a Unix shell, so they aren’t available on Windows yet.')
      const g = (guard ?? {}) as Record<string, unknown>
      const command = typeof g.command === 'string' ? g.command.trim() : ''
      if (!validCommand(command)) throw new Error('That doesn’t look like a command.')
      const why = typeof g.why === 'string' && g.why.trim() ? g.why.trim().slice(0, 300) : 'You asked agents not to run it.'
      const raw = typeof g.folder === 'string' ? g.folder.trim() : ''
      if (raw && (!raw.startsWith('/') || raw.length > 1000)) throw new Error('That folder isn’t a full path.')
      const folder = raw ? normalFolder(raw) : undefined
      const changes = await guardChanges(true)
      const where = folder ? `in ${tilde(folder)}` : 'everywhere'
      const ok = await confirm(
        `Stop agents from running ${command}?`,
        `When Claude Code or Codex is about to run ${command} ${where}, Hatch stops it and tells the agent: “${why}”${changes.length ? ` Hatch adds one hook to ${changes.map((c) => tilde(c.file)).join(', ')}. Your other settings stay as they are.${trust(changes)}` : ''} You can take it out in Corrections at any time.`,
        'Stop it',
      )
      if (!ok) return false
      // Settings first: if one changed during the dialog, nothing is saved
      const list = [...(await readGuards()).filter((x) => !(x.command === command && x.folder === folder)), { id: `g${Date.now().toString(36)}`, command, why, ...(folder ? { folder } : {}) }].slice(-100)
      await writeScripts(list, await readGuard(), await readOutbound())
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      await mkdir(dir, { recursive: true })
      await writeAtomic(guardsFile, JSON.stringify(list, null, 2))
      changed()
      return true
    },
    from,
  )
  // Taking a guard out only lets more run, so it needs no dialog. With the last one gone, the hook comes out too
  handle('sessions:guards:remove', async (id: unknown) => {
    if (typeof id !== 'string') return
    const list = (await readGuards()).filter((g) => g.id !== id)
    await writeAtomic(guardsFile, JSON.stringify(list, null, 2))
    const read = await readGuard()
    const out = await readOutbound()
    await writeScripts(list, read, out)
    if (!list.length && !read && !out) for (const c of await guardChanges(false)) await writeIfSame(c.file, c.before, c.after)
    changed()
  })
  // Whole-file reads of big files. Turning it on asks first; off needs no dialog
  handle(
    'sessions:guards:read',
    async (max: unknown) => {
      if (process.platform === 'win32') throw new Error('Guards need a Unix shell, so they aren’t available on Windows yet.')
      const list = await readGuards()
      if (max === null) {
        await writeAtomic(readGuardFile, '{}')
        const out = await readOutbound()
        await writeScripts(list, undefined, out)
        if (!list.length && !out) for (const c of await guardChanges(false)) await writeIfSame(c.file, c.before, c.after)
        changed()
        return true
      }
      if (typeof max !== 'number' || !Number.isFinite(max) || max < 10_000 || max > 10_000_000) throw new Error('That size isn’t one Hatch can use.')
      const read = { max: Math.round(max) }
      const changes = await guardChanges(true)
      const ok = await confirm(
        'Stop Claude Code reading big files whole?',
        `When Claude Code is about to read all of a file over ${Math.round(read.max / 1000)} KB (about ${Math.round(read.max / 4000)}K tokens), Hatch stops it and tells it to search first, then read the lines it needs. Pictures and PDFs are left alone.${changes.length ? ` Hatch adds one hook to ${changes.map((c) => tilde(c.file)).join(', ')}, the one all of Hatch's guards use. Your other settings stay as they are.${trust(changes)}` : ''}`,
        'Turn on',
      )
      if (!ok) return false
      await writeScripts(list, read, await readOutbound())
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      await writeAtomic(readGuardFile, JSON.stringify(read))
      changed()
      return true
    },
    from,
  )
  // Accounts without the hook get it, after the same kind of dialog
  handle(
    'sessions:guards:everywhere',
    async () => {
      const list = await readGuards()
      const read = await readGuard()
      const out = await readOutbound()
      const changes = list.length || read || out ? await guardChanges(true) : []
      if (!changes.length) return true
      const what = [...list.map((g) => `running ${g.command}`), ...(read ? ['reading big files whole'] : []), ...(out ? ['sending secrets or words you listed'] : [])].join(', ')
      const ok = await confirm('Guard every agent?', `Hatch adds its guard hook to ${changes.map((c) => tilde(c.file)).join(', ')}, so agents there are stopped from ${what} too. Your other settings stay as they are.${trust(changes)}`, 'Add hook')
      if (!ok) return false
      await writeScripts(list, read, out)
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      changed()
      return true
    },
    from,
  )

  // The outbound check: secrets, and words the person never wants sent, in text agents send out
  handle(
    'sessions:guards:outbound',
    async (value: unknown) => {
      if (process.platform === 'win32') throw new Error('Guards need a Unix shell, so they aren’t available on Windows yet.')
      const list = await readGuards()
      const read = await readGuard()
      if (value === null) {
        await writeAtomic(outboundFile, '{}')
        await writeScripts(list, read)
        if (!list.length && !read) for (const c of await guardChanges(false)) await writeIfSame(c.file, c.before, c.after)
        changed()
        return true
      }
      const v = (value ?? {}) as Record<string, unknown>
      const phrases = Array.isArray(v.phrases) ? [...new Set(v.phrases.filter((p): p is string => typeof p === 'string').map((p) => p.trim().slice(0, 80)).filter(Boolean))].slice(0, 50) : []
      const secrets = v.secrets !== false
      const raw = typeof v.folder === 'string' ? v.folder.trim() : ''
      if (raw && (!raw.startsWith('/') || raw.length > 1000)) throw new Error('That folder isn’t a full path.')
      const out: Outbound = { phrases, secrets, ...(raw ? { folder: normalFolder(raw) } : {}) }
      if (!phrases.length && !secrets) throw new Error('Give it a word to look for, or let it look for secrets.')
      const before = await readOutbound()
      const changes = await guardChanges(true)
      // A check that now stops more, or a settings file that needs the hook again, gets a dialog
      const more = !before || (secrets && !before.secrets) || phrases.some((p) => !before.phrases.includes(p)) || (!!before.folder && before.folder !== out.folder)
      if (more || changes.length) {
        const ok = await confirm(
          'Check what agents send out?',
          `Before Claude Code or Codex runs a commit, a pull request, an issue or a comment command ${out.folder ? `in ${tilde(out.folder)}` : 'anywhere'}, Hatch reads the text it sends. ${[secrets ? 'something that looks like a secret' : '', phrases.length ? `any of: ${phrases.join(', ')}` : ''].filter(Boolean).join(', or ')} stops it, and the agent is told what to take out. ${phrases.length ? 'For a word, the same command run again in the same session within 15 minutes goes through, so a false alarm costs one retry, and Hatch counts those. ' : ''}${secrets ? 'A secret never goes through. ' : ''}It runs on this computer and keeps no text in its log.${changes.length ? ` Hatch adds one hook to ${changes.map((c) => tilde(c.file)).join(', ')}. Your other settings stay as they are.${trust(changes)}` : ''}`,
          'Turn on',
        )
        if (!ok) return false
      }
      await writeScripts(list, read, out)
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      await writeAtomic(outboundFile, JSON.stringify(out))
      changed()
      return true
    },
    from,
  )

  return { readGuards }
}
