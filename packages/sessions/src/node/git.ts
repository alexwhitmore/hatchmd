import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { Place } from '../collide.ts'

/**
 * Which repo a folder belongs to, read from `.git` without running git:
 *
 * - a normal checkout has a `.git` folder: that is the common directory
 * - a worktree has a `.git` file, `gitdir: <repo>/.git/worktrees/<name>`, and
 *   that folder's `commondir` file points back to `<repo>/.git`
 *
 * So every worktree of one repo gets the same `repo`.
 */
export async function placeOf(folder: string): Promise<Place> {
  let dir = resolve(folder)
  for (let i = 0; i < 40; i++) {
    const dotGit = join(dir, '.git')
    try {
      const s = await stat(dotGit)
      if (s.isDirectory()) return { repo: dotGit, root: dir }
      const pointer = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, 'utf8'))?.[1]?.trim()
      if (!pointer) return { root: dir }
      const gitdir = isAbsolute(pointer) ? pointer : resolve(dir, pointer)
      // A worktree's folder in the repo points back at this .git file. A copied or made-up .git file
      // naming another repo doesn't, and isn't taken as that repo
      const back = await readFile(join(gitdir, 'gitdir'), 'utf8').then(
        (b) => resolve(gitdir, b.trim()),
        () => null,
      )
      if (back !== dotGit) return { root: dir }
      const common = await readFile(join(gitdir, 'commondir'), 'utf8').then(
        (c) => resolve(gitdir, c.trim()),
        () => gitdir,
      )
      return { repo: common, root: dir }
    } catch {}
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  return {}
}
