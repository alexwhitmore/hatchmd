import { AGENT_LOG_FILE, agentWhoWrote, basename, dirname, extname, type FileSystem, joinPath, mergeAgentLogs, mergeMoveLogs, MOVE_LOG_FILE, stripExt } from '@hatch/vault'
import { type SyncApi, SyncError } from './http.ts'
import { pool, sameBytes } from './pool.ts'

// ---------------------------------------------------------------------------
// Engine

/** What a device remembers between runs. Small: a hash per file. */
export interface SyncState {
  /** Server revision this device has fully pulled */
  rev: number
  /** Hash of each file as of the last time this device and the server agreed */
  base: Record<string, string>
  /** Hash cache keyed by mtime and size, so unchanged files are never re-read */
  local: Record<string, { m: number; s: number; h: string }>
  /**
   * Server paths this device can't hold because another file has the same name
   * apart from letter case (macOS, Windows). Their content was saved as a
   * conflict copy; the device leaves the original alone on the server.
   */
  ignored?: Record<string, true>
  /**
   * Files that were edited live here and saved by another device: the
   * server's copy (named by hash) has everything this device typed, so it
   * replaces the local copy if that's still what the session left on disk
   */
  recheck?: Record<string, { local: string; server: string }>
  /** The server's folder-rules epoch when this device last listed the vault. A new one means list again from 0. */
  epoch?: number
}

export interface StateStore {
  load(): SyncState | null
  save(state: SyncState): void
}

export function memoryStateStore(): StateStore & { state: SyncState | null } {
  return {
    state: null,
    load() {
      return this.state ? structuredClone(this.state) : null
    },
    save(s) {
      this.state = structuredClone(s)
    },
  }
}

export interface SyncReport {
  /** Files written or removed here because they changed elsewhere */
  pulled: string[]
  /** Files sent to the server */
  pushed: string[]
  /** Copies kept because both sides changed the same file */
  conflicts: string[]
  /** Notes changed on both sides whose changes were merged into one (also in pulled) */
  merged: string[]
  /** Local deletions held back for confirmation (looked like an accident) */
  heldDeletes: string[]
  /** Files the server wouldn't take: changed in a folder this account can only view, or can't see. They stay as they are here. */
  refused: string[]
  /** Another round is needed (a write raced another device) */
  again: boolean
}

/** The server refused this one file (a folder rule), which isn't a reason to stop the run */
const refusedHere = (e: unknown) => e instanceof SyncError && e.status === 403 && (e.code === 'folder-hidden' || e.code === 'folder-read-only')

export interface SyncEngineOptions {
  fs: FileSystem
  api: SyncApi
  state: StateStore
  /** Short label used in conflict file names, like "Phone" */
  device?: string
  /** Extra filter on top of the built-in ignore list */
  include?: (path: string) => boolean
  /**
   * Deletions the user confirmed after a run held them back. Only these may go
   * through; anything else that looks like a mass delete is held again.
   */
  confirmedDeletes?: () => ReadonlySet<string> | null
  /** Parallel transfers */
  concurrency?: number
  /** How a file's version is named. Default SHA-256; encrypted vaults use a keyed hash. */
  hash?: (data: Uint8Array) => Promise<string>
  /**
   * Files being edited live by someone else's device, who saves them for
   * everyone. They're left alone both ways until released with `follow`.
   */
  hold?: (path: string) => boolean
  /**
   * Merge notes changed on both sides instead of keeping a conflict copy,
   * when the changes don't touch the same lines. Needs the last version both
   * sides agreed on, so the engine keeps a copy of each note's in `bases`.
   */
  merge?: { bases: BaseStore; text: (base: string, ours: string, theirs: string) => string | null }
  /** A vault this account may only read (a workspace viewer): pull, never push. Changes made here stay here. */
  readOnly?: boolean
}

/** Copies of notes as they were when this device and the server last agreed, by hash */
export interface BaseStore {
  get(hash: string): Promise<Uint8Array | null>
  put(hash: string, data: Uint8Array): Promise<void>
  /** Drop the copies no file needs any more */
  keep?(hashes: ReadonlySet<string>): Promise<void>
}

export function memoryBaseStore(): BaseStore & { map: Map<string, Uint8Array> } {
  const map = new Map<string, Uint8Array>()
  return {
    map,
    get: async (h) => map.get(h) ?? null,
    put: async (h, d) => void map.set(h, d),
    keep: async (keep) => {
      for (const h of [...map.keys()]) if (!keep.has(h)) map.delete(h)
    },
  }
}

/** How coarse a disk's modified times can be: FAT and exFAT keep them to two seconds */
const RACY_MS = 2_000

/** Notes are merged; anything bigger than this keeps a conflict copy */
const MERGE_MAX = 2_000_000

const IGNORED_NAMES = new Set(['.git', '.trash', 'node_modules', '.DS_Store', 'Thumbs.db', 'desktop.ini'])
const DEVICE_LOCAL = new Set(['.obsidian/workspace.json', '.obsidian/workspace-mobile.json', '.hatch/workspace.json'])

/**
 * Settings that make a coding agent run programs (hooks, MCP servers) when it's started in the vault folder.
 * They stay on the device that made them: one synced in from someone else in a shared vault, or from the server,
 * would run on this computer the next time an agent starts here.
 */
const AGENT_RUNS = /^(?:\.claude\/settings(?:\.local)?\.json|\.mcp\.json|\.codex\/.+|\.gemini\/settings\.json|\.cursor\/(?:mcp|hooks)\.json|\.vscode\/tasks\.json)$/i

/** Files that never sync: VCS, trash, OS litter, temp files, per-device layout, agent settings that run programs. */
export function isSyncable(path: string): boolean {
  if (DEVICE_LOCAL.has(path) || AGENT_RUNS.test(path)) return false
  for (const seg of path.split('/')) {
    if (IGNORED_NAMES.has(seg)) return false
    if (seg.startsWith('.hatch-') && seg.endsWith('.tmp')) return false
    if (seg.endsWith('.swp') || seg.startsWith('~$')) return false
  }
  return true
}

export async function sha256(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>)
  let out = ''
  for (const b of new Uint8Array(buf)) out += b.toString(16).padStart(2, '0')
  return out
}

const today = () => new Date().toISOString().slice(0, 10)

/**
 * Two-way, file-level sync. The rules:
 *  - a file changed on one side only takes that side's version
 *  - a note changed on both sides is merged when the changes are on
 *    different lines (with `merge`)
 *  - any other file changed on both sides keeps both: ours stays, theirs is
 *    saved as "Name (conflict <date> <device>).md" next to it
 *  - an edit beats a delete on the other side
 *  - files removed because they were deleted elsewhere go to .trash/, never
 *    straight to oblivion
 *  - a run that would delete many files on the server holds back and asks
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null

  constructor(private o: SyncEngineOptions) {}

  private include(path: string) {
    return isSyncable(path) && (this.o.include?.(path) ?? true)
  }

  private held(path: string) {
    return this.o.hold?.(path) ?? false
  }

  /** Changes asked for while a run may be going: applied at the start of the next one */
  private queued: ((st: SyncState) => void)[] = []

  /**
   * After editing a file live while another device saved it: the server's
   * version `server` holds everything this device typed, and `local` is what
   * the session left on disk here. The next run takes the server's copy (or a
   * newer one) as long as the local file is still exactly that.
   */
  follow(path: string, v: { local: string; server: string }) {
    this.queued.push((st) => {
      ;(st.recheck ??= {})[path] = v
    })
  }

  /**
   * This device takes over saving a live file. `server` is what the device
   * before it uploaded, so this device's copy (which has those edits too)
   * replaces it without a conflict copy. Anything else on the server still
   * gets one.
   */
  adoptServer(path: string, server: string) {
    this.queued.push((st) => {
      st.base[path] = server
    })
  }

  /** Run one sync. Calls made while one is running share its result. */
  run(): Promise<SyncReport> {
    if (!this.running) {
      this.running = this.loop().finally(() => {
        this.running = null
      })
    }
    return this.running
  }

  private async loop(): Promise<SyncReport> {
    let total: SyncReport | null = null
    // A 409 means another device wrote first: pull again and retry, a few times
    for (let round = 0; round < 3; round++) {
      const r = await this.once()
      total = total
        ? {
            pulled: [...total.pulled, ...r.pulled],
            pushed: [...total.pushed, ...r.pushed],
            conflicts: [...total.conflicts, ...r.conflicts],
            merged: [...total.merged, ...r.merged],
            heldDeletes: r.heldDeletes,
            refused: r.refused,
            again: r.again,
          }
        : r
      if (!r.again) break
    }
    return total!
  }

  /** Hash every syncable local file, re-reading only those whose mtime or size changed. */
  private async scan(st: SyncState): Promise<Map<string, string>> {
    const started = Date.now()
    const entries = (await this.o.fs.list()).filter((e) => e.kind === 'file' && this.include(e.path))
    const out = new Map<string, string>()
    const nextLocal: SyncState['local'] = {}
    await pool(entries, 8, async (e) => {
      const cached = st.local[e.path]
      let h = cached && cached.m === e.mtime && cached.s === e.size ? cached.h : ''
      if (!h) h = await this.hashOf(await this.o.fs.readBinary(e.path))
      out.set(e.path, h)
      // A file changed within RACY_MS of this scan could change again with the same modified time (disks
      // that keep times to the second or two) and the same size: a fixed typo. Its hash isn't trusted next
      // time, so that edit can't hide (git calls these "racily clean")
      // A time far in the future (a FAT disk after a time zone change) is no sign of a fresh edit: trusted as is
      nextLocal[e.path] = { m: Math.abs(e.mtime - started) <= RACY_MS ? -1 : e.mtime, s: e.size, h }
    })
    st.local = nextLocal
    return out
  }

  /** How this engine names a version of a file */
  fileHash(data: Uint8Array) {
    return this.hashOf(data)
  }

  private hashOf(data: Uint8Array) {
    return this.o.hash ? this.o.hash(data) : sha256(data)
  }

  private async localHash(path: string): Promise<string | undefined> {
    try {
      return await this.hashOf(await this.o.fs.readBinary(path))
    } catch {
      return undefined
    }
  }

  private async bytes(path: string): Promise<Uint8Array | undefined> {
    try {
      return await this.o.fs.readBinary(path)
    } catch {
      return undefined
    }
  }

  /**
   * Whether `path` still holds `was` (a hash, undefined for no file). Hashing
   * takes a moment, so the last look is a plain read compared byte for byte: a
   * caller that writes straight after never writes over a save the app made
   * while this run was downloading or hashing.
   */
  private async still(path: string, was: string | undefined): Promise<boolean> {
    const a = await this.bytes(path)
    if ((a && (await this.hashOf(a))) !== was) return false
    return sameBytes(a, await this.bytes(path))
  }

  /** Whether `hash` at `path` is a version the server once had: a file pulled from the team, not one made here */
  private async fromServer(path: string, hash: string): Promise<boolean> {
    if (!this.o.api.versions) return false
    try {
      return (await this.o.api.versions(path)).some((v) => v.hash === hash && !v.deleted)
    } catch {
      return false
    }
  }

  private async freePath(path: string) {
    if (!(await this.o.fs.exists(path))) return path
    const ext = extname(path)
    const stem = stripExt(path)
    for (let i = 1; ; i++) {
      const p = ext ? `${stem} ${i}.${ext}` : `${stem} ${i}`
      if (!(await this.o.fs.exists(p))) return p
    }
  }

  private mergeable(path: string) {
    return !!this.o.merge && /\.md$/i.test(path)
  }

  /** Keep a note's agreed version, for merging the next time both sides change it */
  private async remember(path: string, hash: string, data: Uint8Array) {
    if (this.mergeable(path) && data.length <= MERGE_MAX) await this.o.merge!.bases.put(hash, data).catch(() => {})
  }

  /**
   * Both sides changed a note: their changes merged over the version both had
   * (`base`), written here, or null to keep a conflict copy as before. The
   * file must still be what this run saw (`mine`), or it's left alone.
   */
  /** The merged note, null when the two can't be merged, or 'again' when the app saved it while merging (the next run merges that) */
  private async merged(path: string, base: string | undefined, mine: string, theirs: { data: Uint8Array }): Promise<Uint8Array | null | 'again'> {
    if (path === MOVE_LOG_FILE || path === AGENT_LOG_FILE) return this.unioned(path, mine, theirs)
    const m = this.o.merge
    if (!m || !base || !this.mergeable(path) || theirs.data.length > MERGE_MAX) return null
    const was = await m.bases.get(base).catch(() => null)
    if (!was) return null
    let data: Uint8Array
    try {
      data = await this.o.fs.readBinary(path)
    } catch {
      return null
    }
    if (data.length > MERGE_MAX || (await this.hashOf(data)) !== mine) return null
    let text: string | null
    try {
      const dec = new TextDecoder('utf-8', { fatal: true })
      text = m.text(dec.decode(was), dec.decode(data), dec.decode(theirs.data))
    } catch {
      return null
    }
    if (text === null) return null
    const out = new TextEncoder().encode(text)
    if (!sameBytes(data, await this.bytes(path))) return 'again'
    await this.o.fs.writeBinary(path, out)
    return out
  }

  /** The move and agent logs only ever gain lines: both sides' lines, each once, need no base and never conflict */
  private async unioned(path: string, mine: string, theirs: { data: Uint8Array }): Promise<Uint8Array | null | 'again'> {
    if (theirs.data.length > MERGE_MAX) return null
    try {
      const data = await this.o.fs.readBinary(path)
      if (data.length > MERGE_MAX || (await this.hashOf(data)) !== mine) return null
      const dec = new TextDecoder('utf-8', { fatal: true })
      const merge = path === AGENT_LOG_FILE ? mergeAgentLogs : mergeMoveLogs
      const out = new TextEncoder().encode(merge(dec.decode(data), dec.decode(theirs.data)))
      if (!sameBytes(data, await this.bytes(path))) return 'again'
      await this.o.fs.writeBinary(path, out)
      return out
    } catch {
      return null
    }
  }

  private async conflictPath(path: string) {
    const ext = extname(path)
    const label = [today(), this.o.device].filter(Boolean).join(' ')
    const name = `${stripExt(basename(path))} (conflict ${label})${ext ? '.' + ext : ''}`
    return this.freePath(joinPath(dirname(path), name))
  }

  /** Moves `path` to the trash if it still holds `was`. False when the app saved it since. */
  private async toTrash(path: string, was: string) {
    const to = await this.freePath(joinPath('.trash', path))
    if (!(await this.still(path, was))) return false
    await this.o.fs.rename(path, to)
    return true
  }

  /**
   * Remove folders left empty when their files were deleted on another device,
   * and the folders above them that are empty for the same reason. A folder
   * that still holds a file, or an empty folder nobody deleted from, stays.
   */
  private async removeEmptied(emptied: Set<string>) {
    const up = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
    const listing = await this.o.fs.list()
    const dirs = new Set(listing.filter((e) => e.kind === 'dir').map((e) => e.path))
    /** Folders with a file somewhere inside */
    const full = new Set<string>()
    for (const e of listing) if (e.kind === 'file') for (let d = up(e.path); d && !full.has(d); d = up(d)) full.add(d)
    /** Folders this pull took files out of, and the folders above those */
    const touched = new Set<string>()
    for (const start of emptied) for (let d = start; d && !touched.has(d); d = up(d)) touched.add(d)
    const removable = (d: string) => dirs.has(d) && !full.has(d) && [...dirs].every((x) => !x.startsWith(d + '/') || touched.has(x))
    const remove = new Set<string>()
    for (const start of emptied) {
      if (!start || !removable(start)) continue
      let top = start
      while (up(top) && removable(up(top))) top = up(top)
      remove.add(top)
    }
    // Deepest first, and only while empty: a note made since the listing above stops the removal and stays
    for (const top of remove) {
      const inside = [...dirs].filter((x) => x.startsWith(top + '/')).sort((x, y) => y.length - x.length)
      try {
        for (const d of [...inside, top]) await this.o.fs.removeDir(d)
      } catch {}
    }
  }

  private async once(): Promise<SyncReport> {
    const st: SyncState = this.o.state.load() ?? { rev: 0, base: {}, local: {} }
    try {
      return await this.pass(st)
    } catch (e) {
      // A run that fails partway (the network, a crash of the server) keeps what it already did: each
      // file it pulled or pushed is on disk and on the server, so the next run must know they agree.
      // Without this, a note pulled before the failure looked new here and never updated again on a
      // viewer's device, or became a needless conflict copy on an editor's (sync.sim.test.ts found it)
      this.o.state.save(st)
      throw e
    }
  }

  private async pass(st: SyncState): Promise<SyncReport> {
    const { fs, api } = this.o
    for (const q of this.queued.splice(0)) q(st)
    const report: SyncReport = { pulled: [], pushed: [], conflicts: [], merged: [], heldDeletes: [], refused: [], again: false }
    const local = await this.scan(st)
    const n = this.o.concurrency ?? 6
    const ignored = (st.ignored ??= {})

    /** A change from the server left for the next run, because the app saved the file meanwhile */
    let skipped = false
    const skip = () => {
      skipped = true
      report.again = true
    }

    /**
     * Where a file from the server can be written. On a case-insensitive disk
     * "note.md" and "Note.md" are one file: writing the second would destroy
     * the first, so it goes to a conflict copy and the path is ignored here.
     */
    const target = async (path: string): Promise<string | null> => {
      if (local.has(path) || !(await fs.exists(path))) return path
      // The same name, letter for letter: the app made this file since the scan. It isn't another
      // file's case twin, so leave it and let the next run weigh both versions.
      if ((await fs.list(dirname(path))).some((e) => e.kind === 'file' && e.path === path)) {
        skip()
        return null
      }
      return this.conflictPath(path)
    }
    /** Writes a file from the server, unless the app saved over `was` (what this run saw there) since */
    const save = async (path: string, file: { hash: string; data: Uint8Array }, was: string | undefined) => {
      const to = await target(path)
      if (to === null) return null
      if (to === path && !(await this.still(path, was))) {
        skip()
        return null
      }
      await fs.writeBinary(to, file.data)
      local.set(to, file.hash)
      delete st.local[to]
      // The path is ignored here only once its copy is on disk: a failed write leaves it to the next run
      if (to !== path) {
        ignored[path] = true
        report.conflicts.push(to)
      }
      if (to === path) {
        st.base[path] = file.hash
        await this.remember(path, file.hash, file.data)
      }
      return to
    }

    // --- files edited live, now released: take the server's copy ----------
    for (const [path, v] of Object.entries(st.recheck ?? {})) {
      if (this.held(path)) continue
      const mine = local.get(path)
      // Changed here since the session: the normal rules decide
      if (mine !== v.local || (await this.localHash(path)) !== mine) {
        delete st.recheck![path]
        continue
      }
      // Forgotten only once the download is in: a dropped one is asked for again next run
      const file = await api.download(path)
      delete st.recheck![path]
      if (!file) continue
      if (file.hash !== mine) {
        // Saved here during the download: leave the base as it was, so the push merges or keeps a copy
        if ((await save(path, file, mine)) === null) continue
        report.pulled.push(path)
      }
      st.base[path] = file.hash
      await this.remember(path, file.hash, file.data)
    }

    // --- pull ---------------------------------------------------------------
    /** Folders that lost a file to a delete from another device */
    const emptied = new Set<string>()
    let page: Awaited<ReturnType<SyncApi['changes']>>
    let first = true
    /**
     * Where the next page starts. A change left for later (the app saved the file meanwhile)
     * keeps the saved revision before its page, so the next run lists it again.
     */
    let cursor = st.rev
    let replay: number | null = null
    do {
      page = await api.changes(cursor)
      if (first) {
        first = false
        // What this account may read changed (folder rules): list everything again, so newly opened files arrive.
        // Files it can no longer read stay here as they are.
        const was = st.epoch ?? 0
        if (page.epoch !== undefined && page.epoch !== st.epoch) {
          st.epoch = page.epoch
          if (st.rev > 0 && page.epoch !== was) {
            st.rev = cursor = 0
            page = await api.changes(0)
          }
        }
      }
      await pool(
        page.changes.filter((c) => this.include(c.path) && !ignored[c.path] && !this.held(c.path)),
        n,
        async (c) => {
          const base = st.base[c.path]
          const mine = local.get(c.path)
          const theirs = c.deleted ? undefined : c.hash
          if (mine === theirs) {
            if (theirs === undefined) delete st.base[c.path]
            else st.base[c.path] = theirs
            return
          }
          // Nothing new there (often our own earlier upload): our change pushes. On a viewer's device nothing
          // pushes, and a file the team since deleted that this device holds without a base was pulled by a
          // run that never got to save its state (the app quit): it goes the way the team's copy went
          if (theirs === base) {
            if (this.o.readOnly && theirs === undefined && mine !== undefined && (await this.fromServer(c.path, mine))) {
              if (!(await this.toTrash(c.path, mine))) return skip()
              emptied.add(c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '')
              local.delete(c.path)
              report.pulled.push(c.path)
            }
            return
          }
          if (mine === base) {
            // Changed there only. Re-check right before touching the file, in
            // case the app saved it since the scan.
            if ((await this.localHash(c.path)) !== mine) return skip()
            if (theirs === undefined) {
              if (mine !== undefined) {
                if (!(await this.toTrash(c.path, mine))) return skip()
                emptied.add(c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '')
              }
              local.delete(c.path)
              delete st.base[c.path]
            } else {
              const file = await api.download(c.path)
              if (!file) return // deleted again since; a later change says so
              if ((await save(c.path, file, mine)) !== c.path) return
            }
            delete st.local[c.path]
            report.pulled.push(c.path)
            return
          }
          // Changed on both sides
          if (theirs === undefined) {
            // Deleted there, edited here, on a viewer's device: the edit can never go up, so the note goes
            // like everyone else's, to the trash, where this version can still be found
            if (this.o.readOnly && mine !== undefined) {
              if (!(await this.toTrash(c.path, mine))) return skip()
              emptied.add(c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '')
              local.delete(c.path)
              delete st.base[c.path]
              report.pulled.push(c.path)
              return
            }
            // Deleted there, edited here: the edit wins and is uploaded as new
            delete st.base[c.path]
            return
          }
          const file = await api.download(c.path)
          if (!file) return
          if (mine === undefined) {
            // Deleted here, edited there: bring it back, unless something new
            // appeared at that path since the scan
            if (await fs.exists(c.path)) {
              const copy = await this.conflictPath(c.path)
              await fs.writeBinary(copy, file.data)
              local.set(copy, file.hash)
              report.conflicts.push(copy)
              return void (report.again = true)
            }
            if ((await save(c.path, file, undefined)) === c.path) report.pulled.push(c.path)
            return
          }
          // No base, and what is here is a version the team had: a pull the app quit before saving.
          // The team's newer version just takes the path. Without this, an editor's device would keep
          // the old one and push it over the team's
          if (base === undefined && (await this.fromServer(c.path, mine))) {
            if ((await save(c.path, file, mine)) === c.path) report.pulled.push(c.path)
            return
          }
          // Edited on both: one note with both sets of changes when they don't overlap
          const merged = await this.merged(c.path, base, mine, file)
          if (merged === 'again') return skip()
          if (merged) {
            local.set(c.path, await this.hashOf(merged))
            delete st.local[c.path]
            st.base[c.path] = file.hash // the merged note replaces theirs on push
            await this.remember(c.path, file.hash, file.data)
            report.pulled.push(c.path)
            report.merged.push(c.path)
            return
          }
          // A viewer's own version can never go up, so keeping it at the path would leave this note behind
          // the team's for good: the team's version takes the path and ours is kept beside it
          if (this.o.readOnly) {
            const ours = await this.bytes(c.path)
            if (!ours || (await this.hashOf(ours)) !== mine) return skip()
            const copy = await this.conflictPath(c.path)
            await fs.writeBinary(copy, ours)
            local.set(copy, mine)
            if ((await save(c.path, file, mine)) === c.path) {
              report.pulled.push(c.path)
              report.conflicts.push(copy)
              return
            }
            // Saved here meanwhile: the copy goes, so the next round doesn't leave a second one
            if (await this.still(copy, mine)) {
              await fs.remove(copy)
              local.delete(copy)
            }
            return
          }
          // Otherwise keep ours, and save theirs beside it
          const copy = await this.conflictPath(c.path)
          await fs.writeBinary(copy, file.data)
          local.set(copy, file.hash)
          st.base[c.path] = file.hash // ours now replaces theirs on push
          report.conflicts.push(copy)
        },
      )
      if (skipped && replay === null) replay = cursor
      cursor = page.rev
      st.rev = replay ?? cursor
      this.o.state.save(st)
    } while (page.more)

    // A folder renamed, moved or deleted elsewhere arrives as its files going: take the empty folder away too
    if (emptied.size) await this.removeEmptied(emptied).catch(() => {})

    // --- push ---------------------------------------------------------------
    const uploads = this.o.readOnly ? [] : [...local].filter(([p, h]) => st.base[p] !== h && !ignored[p] && !this.held(p)).map(([p]) => p)
    // Files that are new here, by what they hold. A file that went missing with the same
    // contents as one of these was moved or renamed, not lost.
    const arrived = new Map<string, number>()
    for (const p of uploads) if (st.base[p] === undefined) arrived.set(local.get(p)!, (arrived.get(local.get(p)!) ?? 0) + 1)
    const gone = Object.keys(st.base).filter((p) => !local.has(p) && this.include(p) && !ignored[p] && !this.held(p))
    const moved = new Set<string>()
    for (const p of gone) {
      const left = arrived.get(st.base[p]!) ?? 0
      if (!left) continue
      arrived.set(st.base[p]!, left - 1)
      moved.add(p)
    }
    /** Contents whose upload didn't go through this run: a move's old path waits for its new one */
    const notPushed = new Set<string>()
    const agentOf = await agentWhoWrote(fs, uploads)
    await pool(uploads, n, async (path) => {
      let data: Uint8Array
      try {
        data = await fs.readBinary(path)
      } catch {
        return void (report.again = true) // removed since the scan
      }
      let hash = await this.hashOf(data)
      let r: Awaited<ReturnType<SyncApi['upload']>>
      try {
        r = await api.upload(path, st.base[path] ?? '', data, hash, await agentOf(path, data))
      } catch (e) {
        if (!refusedHere(e)) throw e
        // Kept here as it is. A move whose new place was refused doesn't delete the old one either.
        notPushed.add(local.get(path)!)
        report.refused.push(path)
        return
      }
      if (!r.ok) {
        // Someone else wrote first and we haven't seen it (or skipped it while
        // the user was saving). Resolve it now rather than retrying forever.
        const theirs = r.current ? await api.download(path) : null
        if (theirs && theirs.hash === hash) {
          st.base[path] = hash
          return
        }
        const merged = theirs ? await this.merged(path, st.base[path], hash, theirs) : null
        // Saved here while merging: the next run sends that
        if (merged === 'again') {
          notPushed.add(local.get(path)!)
          return void (report.again = true)
        }
        if (theirs && merged) {
          data = merged
          hash = await this.hashOf(merged)
          local.set(path, hash)
          delete st.local[path]
          report.pulled.push(path)
          report.merged.push(path)
        } else if (theirs) {
          const copy = await this.conflictPath(path)
          await fs.writeBinary(copy, theirs.data)
          local.set(copy, theirs.hash)
          report.conflicts.push(copy)
        }
        r = await api.upload(path, theirs?.hash ?? '', data, hash, await agentOf(path, data))
      }
      if (r.ok) {
        st.base[path] = r.hash
        await this.remember(path, r.hash, data)
        report.pushed.push(path)
      } else {
        notPushed.add(local.get(path)!)
        report.again = true
      }
    })

    const deletes = this.o.readOnly ? [] : Object.keys(st.base).filter((p) => !local.has(p) && this.include(p) && !ignored[p] && !this.held(p) && !(moved.has(p) && notPushed.has(st.base[p]!)))
    const known = Object.keys(st.base).length
    // Many files gone at once, or everything: more likely a missing folder than intent.
    // Files that only moved (the same contents turned up at a new path in this run) don't count.
    const lost = deletes.filter((p) => !moved.has(p)).length
    const massive = lost > 50 || (lost > 20 && lost > known / 2) || (local.size === 0 && known > 0)
    const confirmed = this.o.confirmedDeletes?.() ?? null
    const go = !massive ? deletes : deletes.filter((p) => moved.has(p) || !!confirmed?.has(p))
    report.heldDeletes = massive ? deletes.filter((p) => !go.includes(p)) : []
    await pool(go, n, async (path) => {
      let r: Awaited<ReturnType<SyncApi['remove']>>
      try {
        r = await api.remove(path, st.base[path]!)
      } catch (e) {
        if (!refusedHere(e)) throw e
        // Deleted in a folder this account can only view: it comes back from the server when it can be read
        const theirs = await api.download(path).catch(() => null)
        if (theirs && !(await fs.exists(path))) {
          await fs.writeBinary(path, theirs.data)
          local.set(path, theirs.hash)
          st.base[path] = theirs.hash
          report.pulled.push(path)
        }
        report.refused.push(path)
        return
      }
      if (r.ok) {
        delete st.base[path]
        report.pushed.push(path)
        return
      }
      // Already gone there (a delete this device never took, like an encrypted vault's unproved one): nothing left to do
      if (!r.current) {
        delete st.base[path]
        return
      }
      // Changed there after we last saw it: an edit beats a delete, so bring it back
      const theirs = await api.download(path)
      if (theirs && !(await fs.exists(path))) {
        await fs.writeBinary(path, theirs.data)
        local.set(path, theirs.hash)
        st.base[path] = theirs.hash
        report.pulled.push(path)
      } else report.again = true
    })

    this.o.state.save(st)
    await this.o.merge?.bases.keep?.(new Set(Object.values(st.base))).catch(() => {})
    return report
  }
}
