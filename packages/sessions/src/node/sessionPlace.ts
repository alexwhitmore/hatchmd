import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import type { Place } from '../collide.ts'
import type { FileChange, Turn } from '../types.ts'
import type { FolderRule } from './library.ts'

export interface Worked {
  cwd?: string
  files: FileChange[]
  commands?: string[]
  turns?: Turn[]
}

const inside = (folder: string, root: string) => {
  const r = root.replace(/[\\/]+$/, '')
  return folder === r || folder.startsWith(`${r}/`) || folder.startsWith(`${r}\\`)
}

/**
 * The paths a command names, each as it could resolve: words with a separator
 * anywhere (also in quotes), and plain words outside quoted text ("make it
 * work" in a commit message isn't a folder). After a `cd`, `..` starts
 * somewhere else, so those are also read from the session's own folder.
 */
function paths(long: string, cwd: string): string[] {
  // The quote matching below is slow on a long unclosed quote
  const command = long.slice(0, 4000)
  const home = homedir()
  const split = (t: string) => t.split(/[\s"'`;|&()<>=,{}]+/).filter(Boolean)
  const bare = split(command.replace(/(["'])(?:(?!\1).)*\s(?:(?!\1).)*\1/gs, ' '))
  const after = [...command.matchAll(/(?:\bcd|\bpushd|-C)\s+["']?([^\s"';|&)]+)/g)].map((m) => m[1]!)
  const out: string[] = []
  for (const raw of [...split(command).filter((w) => /[\\/]/.test(w)), ...bare, ...after]) {
    const w = raw
      .replace(/\\/g, '/')
      .replace(/^(?:~|\$HOME|\$\{?HOME\}?)(?=\/|$)/, home)
      .replace(/[:.,]+$/, (m) => (m.startsWith('..') ? m : ''))
    out.push(resolve(cwd, w))
    if (w.includes('..')) out.push(resolve(cwd, w.replace(/^(?:\.\.\/)+/, '')))
  }
  return out
}

/**
 * Where a session worked. Its folder's repo, or, for one started in a folder
 * that holds repos (`~/dev`), the repo most of the files it changed are in.
 * A session that changed anything in a folder the person excluded, or ran a
 * command that names one, belongs to no repo here, so nothing said in it lands
 * in another repo's notes.
 *
 * That check reads names, so it can miss one (a search of the whole folder, a
 * link). Use this only where the person reads each line before it's kept: not
 * for recall, the brief or session search, which hand things over on their own.
 */
export async function sessionPlace(s: Worked, o: { place: (folder?: string) => Promise<Place>; ruleFor: (folder?: string) => FolderRule | 'ask' }): Promise<Place> {
  const own = await o.place(s.cwd)
  if (own.repo || !s.cwd) return own
  const cwd = s.cwd
  const excluded = (path: string) => o.ruleFor(path) === 'exclude'
  if (s.commands?.some((c) => paths(c, cwd).some(excluded))) return {}
  // Reads and searches count too: they're steps, not changes
  for (const t of s.turns ?? []) if (t.kind === 'step' && ((t.file && excluded(resolve(cwd, t.file))) || (t.command && paths(t.command, cwd).some(excluded)))) return {}
  const repos = new Map<string, { files: number; roots: Map<string, number> }>()
  const places = new Map<string, Place>()
  let total = 0
  for (const f of s.files) {
    // Codex writes relative paths, and either can hold `..`
    const path = resolve(cwd, f.path)
    const dir = dirname(path)
    const rule = o.ruleFor(dir)
    if (rule === 'exclude' || excluded(path)) return {}
    // A change somewhere else, or in a folder with no rule, counts against a repo here
    total++
    if (rule !== 'include' || !inside(dir, cwd)) continue
    const p = await o.place(dir)
    if (!p.repo || !p.root || !inside(p.root, cwd)) continue
    places.set(p.root, p)
    const r = repos.get(p.repo) ?? { files: 0, roots: new Map<string, number>() }
    r.files++
    r.roots.set(p.root, (r.roots.get(p.root) ?? 0) + 1)
    repos.set(p.repo, r)
  }
  const top = [...repos.values()].toSorted((a, b) => b.files - a.files)[0]
  if (!top || top.files * 2 <= total) return {}
  // Of a repo's worktrees, the one it changed most
  const [first, second] = [...top.roots].toSorted((a, b) => b[1] - a[1])
  return first && first[1] > (second?.[1] ?? 0) ? (places.get(first[0]) ?? {}) : {}
}
