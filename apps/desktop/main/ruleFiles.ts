import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CURSOR_RULES, newRules, RULE_FILES, type RepoRules } from '@hatch/sessions'

/**
 * Reads the rules files at the top of the repos in the included folders (the
 * folder itself and the ones right inside it), never one in an excluded
 * folder and never through a link. Clones and worktrees of a repo count once,
 * with the newest copy of each file.
 */

const MAX_SIZE = 200 * 1024
const MAX_FOLDERS = 500

export interface RuleFilesInput {
  included: string[]
  ruleFor: (folder: string) => 'include' | 'exclude' | 'ask'
  /** The repo key of a folder, undefined outside a repo */
  repoOf: (folder: string) => Promise<string | undefined>
  rootOf: (folder: string) => Promise<string | undefined>
  /** The lines already in the repo's note */
  have: (repo: string) => string[]
  /** Kept or left out before, so it isn't offered again */
  done: (rule: string, repo: string) => boolean
  home: string
}

/** What's in a real folder, without links */
const entries = async (dir: string) => {
  try {
    if (!(await lstat(dir)).isDirectory()) return []
    return (await readdir(dir, { withFileTypes: true })).filter((e) => !e.isSymbolicLink())
  } catch {
    return []
  }
}

const linked = (path: string) =>
  lstat(path).then(
    (s) => s.isSymbolicLink(),
    () => false,
  )

async function ruleFile(path: string): Promise<{ text: string; mtime: number } | null> {
  try {
    const s = await lstat(path)
    if (!s.isFile() || s.size > MAX_SIZE) return null
    return { text: await readFile(path, 'utf8'), mtime: s.mtimeMs }
  } catch {
    return null
  }
}

export async function readRuleFiles(o: RuleFilesInput): Promise<RepoRules[]> {
  const folders = new Set<string>()
  for (const f of o.included) {
    folders.add(f)
    for (const e of await entries(f)) if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') folders.add(join(f, e.name))
  }
  const repos = new Map<string, { folder: string; newest: number; files: Map<string, { text: string; mtime: number }> }>()
  for (const folder of [...folders].slice(0, MAX_FOLDERS)) {
    // A linked .git would pass this folder's rules off as another repo's
    if (/[\u0000-\u001f\u007f]/.test(folder) || (await linked(join(folder, '.git')))) continue
    if (o.ruleFor(folder) !== 'include' || (await o.rootOf(folder)) !== folder) continue
    const repo = await o.repoOf(folder)
    if (!repo) continue
    // Each part checked: a link at .cursor itself would lead out of the repo too
    const cursorDir = (await entries(join(folder, '.cursor'))).some((e) => e.isDirectory() && e.name === 'rules')
    const cursor = cursorDir ? (await entries(join(folder, CURSOR_RULES))).filter((e) => e.isFile() && /^[\w][\w .-]*\.mdc?$/.test(e.name)).map((e) => `${CURSOR_RULES}/${e.name}`) : []
    for (const name of [...RULE_FILES, ...cursor]) {
      const f = await ruleFile(join(folder, name))
      if (!f) continue
      const r = repos.get(repo) ?? { folder, newest: 0, files: new Map<string, { text: string; mtime: number }>() }
      if (f.mtime > r.newest) Object.assign(r, { folder, newest: f.mtime })
      if (f.mtime > (r.files.get(name)?.mtime ?? 0)) r.files.set(name, f)
      repos.set(repo, r)
    }
  }
  const tilde = (p: string) => (p.startsWith(`${o.home}/`) ? `~${p.slice(o.home.length)}` : p)
  return [...repos]
    .map(([repo, r]) => {
      const texts = [...r.files].map(([name, f]) => ({ name, text: f.text }))
      const files = newRules(texts, o.have(repo)).map((f) => ({ ...f, rules: f.rules.filter((rule) => !o.done(rule, repo)) }))
      return { repo, folder: tilde(r.folder), files: files.filter((f) => f.rules.length) }
    })
    .filter((r) => r.files.length)
    .toSorted((a, b) => a.folder.localeCompare(b.folder))
}
