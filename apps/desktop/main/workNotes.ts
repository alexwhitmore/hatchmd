import { chmod, lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import {
  addNote,
  type DeliveredNote,
  keptOnTheirOwn,
  NOTES_FOLDER,
  noteId,
  noteLine,
  noteName,
  noteProposals,
  noteText,
  originUrl,
  readNote,
  repoKey,
  type Session,
  type WorkNotesState,
} from '@hatch/sessions'
import { type SessionLibrary, sessionPlace } from '@hatch/sessions/node'

/**
 * Work notes: what was decided and learned in the repos of one folder (a day
 * job's, say), kept in a vault of their own and never in a vault Hatch has
 * open. Sessions started in that folder are read by a library of their own
 * (its own encrypted store, `sessions/work/`). The personal library never
 * reads inside the folder (`never`), and the MCP tools skip it too, so they
 * stay out of the board, session search, recall and corrections. Only their
 * notes leave it, through the recall hook, and only to agents working inside
 * the folder (`under`), which get no personal notes.
 *
 * Lines are kept on their own like personal ones (keptOnTheirOwn): Hatch
 * writes them itself, so the ledger `work-kept.json` lists what it wrote, and
 * a line added to the work vault some other way never reaches an agent.
 */

export type WorkSettings = Omit<WorkNotesState, 'kept'>

/** What Hatch kept, for one vault: a new vault starts empty, so its notes are written again */
type Ledger = { vault: string; kept: Record<string, { at: number; text: string }> }

const EVERY = 10 * 60_000
const LEDGER_MAX = 5000

const fold = (p: string) => {
  const r = resolve(p).replace(/[\\/]+$/, '') || sep
  return process.platform === 'darwin' || process.platform === 'win32' ? r.toLowerCase() : r
}
/** Whether a path is a folder or inside it, as spelled; case folded where the disk ignores case */
export const inside = (path: string, folder: string) => {
  const p = fold(path)
  const f = fold(folder)
  return p === f || p.startsWith(f.endsWith(sep) ? f : f + sep)
}
/** The folder as on disk, links followed: agents record the real folder */
export const real = (path: string) => realpath(path).catch(() => resolve(path))
/** Whether two folders overlap: the same, or one inside the other, links followed */
export const overlap = async (a: string, b: string) => {
  const [ra, rb] = [await real(a), await real(b)]
  return inside(ra, rb) || inside(rb, ra) || inside(a, b) || inside(b, a)
}

/** The work folder as on disk, then as picked (through a link): every spelling a tool may record */
export async function readWorkFolders(dir: string, readOr: (path: string) => Promise<string | null>): Promise<string[]> {
  try {
    const s = JSON.parse((await readOr(join(dir, 'work-notes.json'))) ?? '{}') as { folder?: unknown; aliases?: unknown }
    if (typeof s.folder !== 'string' || !s.folder) return []
    return [...new Set([s.folder, ...(Array.isArray(s.aliases) ? s.aliases.filter((a): a is string => typeof a === 'string' && !!a) : [])])]
  } catch {
    return []
  }
}

export function workNotes(ctx: {
  dir: string
  /** A library over `dir/work`, with this folder included and nothing else */
  library: (folder: string) => Promise<SessionLibrary>
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
  /** The work notes changed: write notes.json again */
  changed: () => void
  /** Folders a work vault must stay apart from: the vaults open in Hatch */
  apart?: () => string[]
  now?: () => number
}) {
  const settingsFile = join(ctx.dir, 'work-notes.json')
  const keptFile = join(ctx.dir, 'work-kept.json')
  const now = ctx.now ?? Date.now
  const readJson = async <T>(path: string, empty: T): Promise<T> => {
    try {
      const v: unknown = JSON.parse((await ctx.readOr(path)) ?? '')
      return v && typeof v === 'object' ? (v as T) : empty
    } catch {
      return empty
    }
  }
  const save = async (path: string, value: unknown) => {
    await ctx.writeAtomic(path, JSON.stringify(value))
    await chmod(path, 0o600)
  }
  const settings = async (): Promise<WorkSettings> => {
    const s = await readJson<Partial<WorkSettings>>(settingsFile, {})
    return { folder: typeof s.folder === 'string' ? s.folder : null, vault: typeof s.vault === 'string' ? s.vault : null }
  }
  const folders = () => readWorkFolders(ctx.dir, ctx.readOr)
  const ledger = async (vault: string): Promise<Ledger['kept']> => {
    const l = await readJson<Partial<Ledger>>(keptFile, {})
    return l.vault === vault && l.kept && typeof l.kept === 'object' ? l.kept : {}
  }

  /**
   * Whether Hatch may write this file: the vault (links followed) apart from
   * the work folder and every open vault, and no link on the way in, so
   * nothing lands inside the work folder. Asked again before each write.
   */
  const writable = async (s: { folder: string; vault: string }, file: string): Promise<'yes' | 'no vault' | 'no file'> => {
    const vault = await real(s.vault)
    if (await overlap(vault, s.folder)) return 'no vault'
    for (const v of ctx.apart?.() ?? []) if (await overlap(vault, v)) return 'no vault'
    if ((await lstat(join(s.vault, NOTES_FOLDER)).catch(() => null))?.isSymbolicLink()) return 'no vault'
    if ((await lstat(file).catch(() => null))?.isSymbolicLink()) return 'no file'
    return inside(await real(dirname(file)), join(vault, NOTES_FOLDER)) || !(await lstat(dirname(file)).catch(() => null)) ? 'yes' : 'no vault'
  }

  /** The work vault's Agent notes, read from disk: the window has the other vault open */
  const notes = async (vault: string) => {
    const dir = join(vault, NOTES_FOLDER)
    let names: string[] = []
    try {
      names = (await readdir(dir)).filter((n) => n.endsWith('.md')).slice(0, 200)
    } catch {
      return []
    }
    const out: { path: string; text: string; repo?: string }[] = []
    for (const n of names) {
      if ((await lstat(join(dir, n)).catch(() => null))?.isSymbolicLink()) continue
      const text = await ctx.readOr(join(dir, n))
      if (text === null) continue
      const r = readNote(text)
      out.push({ path: `${NOTES_FOLDER}/${n}`, text, ...(r.repo ? { repo: r.repo } : {}) })
    }
    return out
  }

  /** The lines Hatch kept in the work vault, for the hook: only those still in a note, in the words kept, for agents inside the work folder */
  const delivered = async (): Promise<DeliveredNote[]> => {
    const s = await settings()
    if (!s.folder || !s.vault) return []
    const kept = await ledger(s.vault)
    const out: DeliveredNote[] = []
    for (const n of await notes(s.vault)) {
      if (!n.repo) continue
      const repo = n.repo
      for (const i of readNote(n.text).items) {
        const id = noteId(i.text, repo)
        if (kept[id]?.text === noteText(i.text)) out.push({ text: noteText(i.text), repo, at: kept[id].at, under: s.folder, ...(i.session ? { session: i.session } : {}) })
      }
    }
    return out
  }

  /** Bumped by every change of settings: a look under the old ones stops writing */
  let gen = 0
  let running: Promise<void> | null = null
  /** One look: new facts from the last 30 days of work sessions, written to their repo's note and kept */
  const once = async () => {
    const g = gen
    const s = await settings()
    if (!s.folder || !s.vault) return
    const at = { folder: s.folder, vault: s.vault }
    const l = await ctx.library(at.folder)
    if (g !== gen) return
    await l.scan()
    if (g !== gen) return
    const since = now() - 30 * 86_400_000
    const sessions: Session[] = []
    const places = new Map<string, { repo: string; folder: string } | undefined>()
    for (const sum of l.list({ limit: 400 })) {
      if (sum.updated < since || sum.parent || !sum.cwd || !inside(sum.cwd, at.folder)) continue
      const one = await l.get(sum.id)
      if (!one) continue
      sessions.push(one)
      const p = await sessionPlace(one, l)
      const origin = p.repo ? repoKey(originUrl((await ctx.readOr(join(p.repo, 'config'))) ?? '')) : ''
      places.set(one.id, p.repo && p.root ? { repo: origin || p.repo, folder: p.root } : undefined)
    }
    const existing = await notes(at.vault)
    const kept = await ledger(at.vault)
    // Only lines in the ledger count as had: one in a note and not there (a crash, a wiped ledger) is recorded again below, not lost
    const have = new Map<string, string[]>()
    for (const n of existing) {
      const repo = n.repo
      if (repo)
        have.set(repo, [
          ...(have.get(repo) ?? []),
          ...readNote(n.text)
            .items.filter((i) => kept[noteId(i.text, repo)]?.text === noteText(i.text))
            .map((i) => i.text),
        ])
    }
    // Filtered before the cut, so lines held back never take a safe line's place
    const list = keptOnTheirOwn(noteProposals({ sessions, placeOf: (x) => places.get(x.id), done: new Set(Object.keys(kept)), kept: have, now: now(), max: 10_000 }))
    let wrote = false
    for (const p of list) {
      if (g !== gen) break
      const note = existing.find((n) => n.repo === p.repo)
      const path = note?.path ?? noteName(p.repo, (name) => existing.some((n) => n.path === name))
      const file = join(at.vault, path)
      const ok = await writable(at, file)
      if (ok === 'no vault') break
      if (ok === 'no file') continue
      const before = await ctx.readOr(file)
      if (g !== gen) break
      if (!before || !readNote(before).items.some((i) => noteText(i.text) === noteText(p.text))) {
        const after = addNote(before, noteLine(p), p.repo, p.folder)
        await ctx.writeAtomic(file, after)
        if (!note) existing.push({ path, text: after, repo: p.repo })
      }
      if (g !== gen) break
      kept[p.id] = { at: now(), text: noteText(p.text) }
      // Saved after each line: one written and not in the ledger would never reach an agent
      const trimmed = Object.entries(kept)
        .toSorted((a, b) => b[1].at - a[1].at)
        .slice(0, LEDGER_MAX)
      await save(keptFile, { vault: at.vault, kept: Object.fromEntries(trimmed) } satisfies Ledger)
      wrote = true
    }
    if (wrote) ctx.changed()
  }
  /** One look at a time. Asked during one, another follows it, and the caller waits for that one: settings may have changed */
  let next: Promise<void> | null = null
  const look = (): Promise<void> => {
    if (!running) return (running = once().finally(() => (running = null)))
    return (next ??= running
      .catch(() => {})
      .then(() => {
        next = null
        return look()
      }))
  }

  let timer: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = null
  }
  const start = async () => {
    const s = await settings()
    stop()
    if (!s.folder || !s.vault) return
    timer = setInterval(() => void look().catch(() => {}), EVERY)
    void look().catch(() => {})
  }

  return {
    settings,
    delivered,
    look,
    start,
    stop,
    state: async (): Promise<WorkNotesState> => ({ ...(await settings()), kept: (await delivered()).length }),
    folders,
    /** New settings; `aliases` are other spellings of a new folder */
    set: async (next: Partial<WorkSettings>, aliases?: string[]) => {
      gen++
      // A look under the old settings finishes first, so it can't write after these
      await running?.catch(() => {})
      const had = await readJson<Record<string, unknown>>(settingsFile, {})
      await save(settingsFile, { ...had, ...(await settings()), ...next, ...(aliases ? { aliases } : {}) })
      ctx.changed()
      await start()
    },
    /** Off: settings and the ledger go; the window's next turn on starts clean */
    off: async () => {
      gen++
      stop()
      await running?.catch(() => {})
      await save(settingsFile, { folder: null, vault: null })
      await save(keptFile, { vault: '', kept: {} } satisfies Ledger)
      ctx.changed()
    },
  }
}
