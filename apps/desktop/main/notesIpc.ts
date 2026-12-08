import { chmod } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { type DeliveredNote, needsCare, needsCheck, noteId, type NoteProposal, noteProposals, notesWeek, noteText, originUrl, repoKey, type Session } from '@hatch/sessions'
import { type SessionLibrary, sessionPlace } from '@hatch/sessions/node'
import type { Handle } from './sessions.ts'

/**
 * Notes your agents share (see notes.ts in @hatch/sessions). The window
 * reads the vault's "Agent notes" and sends them here. Hatch hands an agent
 * only the lines the person kept in Hatch: their ids are in `notes-kept.json`,
 * so a line added or changed in the note some other way (a teammate's copy, a
 * merge, a plugin) waits on "Notes to keep" until the person keeps it too.
 * The kept lines go to `notes.json` for the recall hook. All three files are
 * readable only by the person's user.
 *
 * A note follows its repo when the repo moves: the folder in its front matter
 * is asked for its origin now, so a note kept as github.com/a/old still
 * reaches agents in that folder once its remote says github.com/a/new.
 */

export interface SyncedNote {
  path: string
  repo?: string
  folder?: string
  items: { id: string; text: string; session?: string }[]
}

type Ledger = Record<string, { at: number; text: string }>

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined)

/** What the window sent, checked: it's the window's word, not the vault's */
function cleanSync(v: unknown): SyncedNote[] {
  if (!Array.isArray(v)) return []
  const out: SyncedNote[] = []
  for (const n of v.slice(0, 200)) {
    if (!n || typeof n !== 'object') continue
    const o = n as Record<string, unknown>
    const path = str(o.path, 500)
    if (!path || !Array.isArray(o.items)) continue
    const items: SyncedNote['items'] = []
    for (const i of o.items.slice(0, 500)) {
      const r = (i ?? {}) as Record<string, unknown>
      const id = str(r.id, 20)
      const text = str(r.text, 600)
      const session = str(r.session, 200)
      if (id && text) items.push({ id, text, ...(session && /^[\w.:-]+$/.test(session) ? { session } : {}) })
    }
    const repo = str(o.repo, 500)
    const folder = str(o.folder, 500)
    out.push({ path, items, ...(repo ? { repo } : {}), ...(folder ? { folder } : {}) })
  }
  return out
}

export function registerNotes(ctx: {
  handle: Handle
  dir: string
  home: string
  library: () => Promise<SessionLibrary>
  /** Whether the recall hook is in for any agent: without it, kept notes reach no one */
  recallOn: () => Promise<boolean>
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
  /** Tells the window to read again */
  changed?: () => void
  /** Kept lines from elsewhere (the work vault, see workNotes.ts), handed to agents beside these */
  extra?: () => Promise<DeliveredNote[]>
}) {
  const { handle, dir, home, readOr } = ctx
  const notesFile = join(dir, 'notes.json')
  const keptFile = join(dir, 'notes-kept.json')
  const droppedFile = join(dir, 'notes-dropped.json')
  /** Written by the recall hook: which kept notes went to which session */
  const notesLog = join(dir, 'notes-used.log')
  let synced: SyncedNote[] = []
  /** Whether the window has sent its notes yet: before that, the personal lines already delivered stay as they are */
  let heard = false

  const readJson = async <T>(path: string, empty: T): Promise<T> => {
    try {
      const v: unknown = JSON.parse((await readOr(path)) ?? '')
      return v && typeof v === 'object' ? (v as T) : empty
    } catch {
      return empty
    }
  }
  const save = async (path: string, value: unknown) => {
    await ctx.writeAtomic(path, JSON.stringify(value))
    await chmod(path, 0o600)
  }
  /** A note's repo as the hook matches it: a remote stays as it is, a folder becomes git's common directory */
  const keyOf = async (repo: string | undefined): Promise<string | undefined> => {
    if (!repo) return undefined
    if (!/^(?:~|\/|[A-Za-z]:[\\/])/.test(repo)) return repoKey(`https://${repo}`) || undefined
    if (/^[\\/]{2}/.test(repo)) return undefined
    const folder = resolve(repo.replace(/^~(?=$|[\\/])/, home))
    return (await (await ctx.library()).place(folder)).repo
  }
  /** A session's repo: its origin remote when it has one, else git's common directory */
  const placeOf = async (l: SessionLibrary, s: Pick<Session, 'cwd' | 'files'>): Promise<{ repo: string; folder: string } | undefined> => {
    const p = await sessionPlace(s, l)
    if (!p.repo || !p.root) return undefined
    const origin = repoKey(originUrl((await readOr(join(p.repo, 'config'))) ?? ''))
    return { repo: origin || p.repo, folder: p.root }
  }

  /** The repo the note's folder belongs to now, when it isn't the one in the note: the remote moved or was renamed */
  const movedTo = async (folder: string | undefined, repo: string): Promise<string | undefined> => {
    // A network path (//host/share) would make the disk reach out to that host: only local folders
    if (!folder || !/^(?:~|\/|[A-Za-z]:[\\/])/.test(folder) || /^[\\/]{2}/.test(folder)) return undefined
    const dir = resolve(folder.replace(/^~(?=$|[\\/])/, home))
    const common = (await (await ctx.library()).place(dir)).repo
    if (!common) return undefined
    const now = repoKey(originUrl((await readOr(join(common, 'config'))) ?? '')) || common
    return now !== repo ? now : undefined
  }

  /**
   * Notes from the vault with the repo key resolved and each line's id worked out here: the window's ids aren't trusted.
   * `also` is where the repo lives now when it moved; a line's id stays tied to the repo it was kept for.
   */
  const resolved = async () => {
    const out: { path: string; repo: string; also?: string; items: { id: string; text: string; session?: string }[] }[] = []
    for (const n of synced) {
      const repo = await keyOf(n.repo).catch(() => undefined)
      if (!repo) continue
      const also = await movedTo(n.folder, repo).catch(() => undefined)
      out.push({ path: n.path, repo, ...(also ? { also } : {}), items: n.items.map((i) => ({ ...i, id: noteId(i.text, repo) })) })
    }
    return out
  }
  /** Kept: the id and the very words kept, so a line made to share a kept line's id still isn't the line kept */
  const isKept = (kept: Ledger, id: string, text: string) => kept[id]?.text === noteText(text)

  /** The kept lines, written where the hook reads them: newest first, under the repo's old and new key, each line once per key */
  const deliver = async () => {
    const kept = await readJson<Ledger>(keptFile, {})
    const all: DeliveredNote[] = []
    for (const n of await resolved())
      for (const i of n.items)
        if (isKept(kept, i.id, i.text))
          for (const repo of [n.repo, ...(n.also ? [n.also] : [])]) all.push({ text: noteText(i.text), repo, at: kept[i.id]!.at, ...(i.session ? { session: i.session } : {}) })
    if (!heard) {
      // Work notes changed before the window synced (see workNotes.ts): only theirs are replaced
      try {
        const had: unknown = JSON.parse((await readOr(notesFile)) ?? '[]')
        if (Array.isArray(had))
          for (const d of had as DeliveredNote[]) if (d && typeof d.text === 'string' && typeof d.repo === 'string' && typeof d.at === 'number' && d.under === undefined) all.push(d)
      } catch {
        // None delivered yet
      }
    }
    if (ctx.extra) all.push(...(await ctx.extra().catch(() => [])))
    const out: DeliveredNote[] = []
    const seen = new Set<string>()
    for (const d of all.toSorted((a, b) => b.at - a.at)) {
      const key = `${d.under ?? ''}\n${d.repo}\n${d.text.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(d)
    }
    const text = JSON.stringify(out)
    if ((await readOr(notesFile)) !== text) await save(notesFile, out)
  }

  /** One change to the ledgers at a time: two quick Keeps mustn't lose one */
  let line: Promise<unknown> = Promise.resolve()
  const inLine = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = line.then(fn, fn)
    line = next.catch(() => {})
    return next
  }

  handle('sessions:notes:sync', async (v: unknown) => {
    const before = JSON.stringify(synced)
    synced = cleanSync(v)
    heard = true
    await inLine(deliver)
    // The lines waiting to be kept changed with the note
    if (JSON.stringify(synced) !== before) ctx.changed?.()
  })

  let cache: { at: number; list: NoteProposal[]; sessions: Session[]; places: Map<string, { repo: string; folder: string } | undefined> } | null = null
  let reading: Promise<NoteProposal[]> | null = null
  /** A month of sessions: slow, so read at most every couple of minutes, and once for callers that ask together */
  const proposals = () =>
    cache && Date.now() - cache.at < 2 * 60_000
      ? Promise.resolve(cache.list)
      : (reading ??= (async () => {
          const l = await ctx.library()
          const since = Date.now() - 30 * 86_400_000
          const sessions: Session[] = []
          const places = new Map<string, { repo: string; folder: string } | undefined>()
          for (const sum of l.list({ limit: 400 })) {
            if (sum.updated < since || sum.parent) continue
            const s = await l.get(sum.id)
            if (!s) continue
            sessions.push(s)
            places.set(s.id, await placeOf(l, s))
          }
          const keptText = new Map<string, string[]>()
          for (const n of await resolved()) for (const repo of [n.repo, ...(n.also ? [n.also] : [])]) keptText.set(repo, [...(keptText.get(repo) ?? []), ...n.items.map((i) => i.text)])
          const list = noteProposals({ sessions, placeOf: (s) => places.get(s.id), done: new Set(), kept: keptText, now: Date.now() })
          cache = { at: Date.now(), list, sessions, places }
          return list
        })().finally(() => (reading = null)))

  handle('sessions:notes', async () => {
    const list = await proposals()
    const kept = await readJson<Ledger>(keptFile, {})
    const dropped = await readJson<Ledger>(droppedFile, {})
    // Lines in the notes Hatch wasn't told to keep: added by hand, by a teammate's copy, or changed since
    const waiting = (await resolved()).flatMap((n) =>
      n.items.filter((i) => !isKept(kept, i.id, i.text) && !dropped[i.id]).map((i) => ({ ...i, path: n.path, check: needsCheck(i.text), ...(needsCare(i.text) ? { care: true } : {}) })),
    )
    const delivered = await readJson<DeliveredNote[]>(notesFile, [])
    const week =
      cache && Array.isArray(delivered)
        ? notesWeek({ log: (await readOr(notesLog)) ?? '', sessions: cache.sessions, kept: delivered, repoOf: (s) => cache?.places.get(s.id)?.repo, now: Date.now() })
        : undefined
    return { proposals: list.filter((p) => !kept[p.id] && !dropped[p.id]), waiting, reaching: await ctx.recallOn(), ...(week ? { week } : {}) }
  })

  /** The words behind an id: a proposal Hatch made, or a line in a note */
  const textOf = async (id: string) => cache?.list.find((p) => p.id === id)?.text ?? (await resolved()).flatMap((n) => n.items).find((i) => i.id === id)?.text
  const mark = (file: string, id: unknown) =>
    inLine(async () => {
      if (typeof id !== 'string' || !/^[a-z0-9]{1,20}$/.test(id)) throw new Error('Not a note.')
      const text = await textOf(id)
      if (text === undefined) throw new Error('That note isn’t there any more.')
      const ledger = await readJson<Ledger>(file, {})
      ledger[id] = { at: Date.now(), text: noteText(text) }
      // The newest few thousand are enough to remember
      const list = Object.entries(ledger)
        .sort((a, b) => b[1].at - a[1].at)
        .slice(0, 5000)
      await save(file, Object.fromEntries(list))
      if (file === keptFile) await deliver()
    })
  handle('sessions:notes:keep', (id: unknown) => mark(keptFile, id))
  handle('sessions:notes:drop', (id: unknown) => mark(droppedFile, id))
  handle('sessions:notes:rulefiles', async () => {
    const l = await ctx.library()
    const kept = await readJson<Ledger>(keptFile, {})
    const dropped = await readJson<Ledger>(droppedFile, {})
    const notes = await resolved()
    const { readRuleFiles } = await import('./ruleFiles.ts')
    return readRuleFiles({
      included: Object.entries(l.settings.folders).flatMap(([f, r]) => (r === 'include' ? [f] : [])),
      ruleFor: (f) => l.ruleFor(f),
      repoOf: async (f) => (await placeOf(l, { cwd: f, files: [] }))?.repo,
      rootOf: async (f) => (await l.place(f)).root,
      have: (repo) => notes.filter((n) => n.repo === repo).flatMap((n) => n.items.map((i) => i.text)),
      done: (rule, repo) => {
        const id = noteId(rule, repo)
        return !!kept[id] || !!dropped[id]
      },
      home,
    })
  })
  return { notesFile, notesLog, redeliver: () => inLine(deliver) }
}
