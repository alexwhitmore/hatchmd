import { gitBlobSha, type GitHubClient, GitHubError } from './github.ts'

export { githubClient, gitBlobSha, parseRepo, GitHubError, type GitHubClient, type RepoRef, type RepoInfo, type CommitInfo, type TreeEntry } from './github.ts'

/**
 * Backups to a git repo. Each backup is one commit holding the whole vault
 * as it is now, so the repo is an ordinary git history you can clone,
 * browse on GitHub, or restore single files from. This is not sync: the
 * vault is always the source of truth and the repo follows it.
 */

export interface BackupSource {
  list(): Promise<{ path: string; size: number }[]>
  read(path: string): Promise<Uint8Array>
}

export interface BackupResult {
  /** The new commit, or null when nothing changed */
  commit: string | null
  changed: string[]
  removed: string[]
  /** Files left out because they're too big for GitHub */
  skipped: string[]
}

/** GitHub refuses files over 100 MB and warns over 50 MB */
export const MAX_FILE = 50 * 1024 * 1024
const MARKER = '.hatch-backup'
const MODE = '100644'
const TREE_CHUNK = 400

/** Which vault files go into backups: notes, attachments and settings, never caches or trash. */
export function isBackedUp(path: string): boolean {
  const parts = path.split('/')
  if (parts[0] === '.trash' || parts[0] === '.git') return false
  if (parts[0] === '.obsidian') return !/^workspace.*\.json$/.test(parts[parts.length - 1]!) && parts[1] !== 'cache'
  if (parts[0] === '.hatch') return parts[1] !== 'cache' && parts[1] !== 'trash'
  return !parts.some((p) => p.startsWith('.')) && !/^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(parts[parts.length - 1]!)
}

// ignoreBOM keeps a leading byte-order mark, so the text round-trips to the same bytes
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function asText(data: Uint8Array): string | null {
  if (data.length > 1024 * 1024 || data.includes(0)) return null
  try {
    return utf8.decode(data)
  } catch {
    return null
  }
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = Array.from({ length: items.length })
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

export interface BackupOptions {
  /** A short note for the commit message, e.g. "Automatic backup" */
  title?: string
  onProgress?(done: number, total: number): void
  /** Go ahead even though this would remove many files from the repo */
  allowLargeDelete?: boolean
  /** Go ahead with a repo that already has files Hatch didn't put there */
  allowForeignRepo?: boolean
}

/** Thrown before anything is written, when a backup looks wrong. `reason` says which check stopped it. */
export class BackupHeld extends Error {
  constructor(
    message: string,
    readonly reason: 'empty-vault' | 'large-delete' | 'foreign-repo',
    readonly count = 0,
  ) {
    super(message)
  }
}

export async function backUp(gh: GitHubClient, source: BackupSource, opts: BackupOptions = {}): Promise<BackupResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await once(gh, source, opts)
    } catch (e) {
      // The branch moved under us (another device backed up): start again from the new head
      if (attempt < 2 && e instanceof GitHubError && e.status === 422 && /changed somewhere else/.test(e.message)) continue
      throw e
    }
  }
}

async function once(gh: GitHubClient, source: BackupSource, opts: BackupOptions): Promise<BackupResult> {
  const state = await gh.headState()
  let head = state.sha
  const empty = state.empty
  if (empty) {
    await gh.initEmpty('Start Hatch backups')
    head = await gh.head()
  }
  const remote = new Map<string, string>()
  const baseTree = head ? await gh.commitTree(head) : null
  if (baseTree) for (const e of await gh.tree(baseTree)) remote.set(e.path, e.sha)
  // A repo Hatch didn't start could be the wrong one: a backup would replace its files
  if (remote.size && !remote.has(MARKER) && !opts.allowForeignRepo)
    throw new BackupHeld('This repo already has files that didn’t come from Hatch. Use a new, empty repo, or confirm that this one is right.', 'foreign-repo', remote.size)

  const files = (await source.list()).filter((f) => isBackedUp(f.path))
  if (!files.length && remote.size > 1) throw new BackupHeld('The vault looks empty, so nothing was backed up. The files in the repo are untouched.', 'empty-vault')
  const skipped = files.filter((f) => f.size > MAX_FILE).map((f) => f.path)
  const local = files.filter((f) => f.size <= MAX_FILE)

  // Find what changed by comparing git's own content ids
  const changes: { path: string; data: Uint8Array }[] = []
  const unreadable: string[] = []
  let read = 0
  await pool(local, 8, async (f) => {
    let data: Uint8Array
    try {
      data = await source.read(f.path)
    } catch {
      // One file we can't read (locked, deleted mid-backup) shouldn't stop the rest
      unreadable.push(f.path)
      return
    }
    if ((await gitBlobSha(data)) !== remote.get(f.path)) changes.push({ path: f.path, data })
    opts.onProgress?.(++read, local.length)
  })
  skipped.push(...unreadable)
  const here = new Set(local.map((f) => f.path))
  // Remote files that aren't vault files (like .github/ or the marker) are left alone
  const removed = [...remote.keys()].filter((p) => p !== MARKER && isBackedUp(p) && !here.has(p) && !skipped.includes(p))
  const backedUp = [...remote.keys()].filter((p) => p !== MARKER && isBackedUp(p)).length
  if (!opts.allowLargeDelete && removed.length > 20 && removed.length > backedUp / 2)
    throw new BackupHeld(
      `This backup would remove ${removed.length} of ${backedUp} files from the repo. Nothing was changed. If you meant to delete them, back up again and confirm.`,
      'large-delete',
      removed.length,
    )
  if (!changes.length && !removed.length) return { commit: null, changed: [], removed: [], skipped }

  // Text goes inline in the tree; anything else is uploaded as a blob first
  changes.sort((a, b) => a.path.localeCompare(b.path))
  const entries = await pool(changes, 4, async (c) => {
    const text = asText(c.data)
    return text !== null ? { path: c.path, mode: MODE, content: text } : { path: c.path, mode: MODE, sha: await gh.blob(c.data) }
  })
  const all = [...entries, ...removed.map((path) => ({ path, mode: MODE, sha: null }))]
  let tree = baseTree
  for (let i = 0; i < all.length; i += TREE_CHUNK) tree = await gh.createTree(tree, all.slice(i, i + TREE_CHUNK))

  const changed = changes.map((c) => c.path)
  const summary = [changed.length && `${changed.length} changed`, removed.length && `${removed.length} removed`].filter(Boolean).join(', ')
  const list = [...changed.map((p) => `M ${p}`), ...removed.map((p) => `D ${p}`)]
  const message = `${opts.title ?? 'Backup'}: ${summary}\n\n${list.slice(0, 50).join('\n')}${list.length > 50 ? `\n…and ${list.length - 50} more` : ''}\n`
  const commit = await gh.createCommit(message, tree!, head ? [head] : [])
  await gh.setHead(commit, !head)
  return { commit, changed, removed, skipped }
}
