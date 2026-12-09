// When each file of a vault last changed, from its Git history. A site built on
// a host like Cloudflare Pages starts from a fresh clone, where every file's time
// is the moment of the clone, so "Last updated" would show the build day on every
// page. The last commit that touched a file is the time its words last changed.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const run = async (dir: string, args: string[]) =>
  (
    await exec('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: dir,
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    })
  ).stdout

/**
 * Each vault path (relative to `dir`) and the time in ms of the last commit that
 * changed it. Files with changes not yet committed are left out, as are files
 * whose history a shallow clone cut off, so their own file time stands.
 * null when `dir` isn't in a Git repository or Git isn't installed.
 */
export async function gitTimes(dir: string): Promise<Map<string, number> | null> {
  // Git prints paths from the repository's top; the vault may be a folder inside it.
  // Git works the prefix out itself, so a symlinked path (macOS /var is /private/var) still matches.
  let prefix: string
  try {
    const [top = '', inside = ''] = (await run(dir, ['rev-parse', '--show-toplevel', '--show-prefix'])).split('\n')
    if (!top) return null
    prefix = inside
  } catch {
    return null
  }
  // A shallow clone's oldest commit lists every file as new: its dates say nothing
  const cut = new Set<string>()
  try {
    const file = (await run(dir, ['rev-parse', '--git-path', 'shallow'])).trim()
    for (const line of (await readFile(isAbsolute(file) ? file : join(dir, file), 'utf8')).split('\n')) if (line.trim()) cut.add(line.trim())
  } catch {
    // Not shallow: no such file
  }
  let log: string
  try {
    log = await run(dir, ['log', '--no-renames', '--format=%x01%H %ct', '--name-only', '--', '.'])
  } catch {
    // A repository with no commits yet
    return new Map()
  }
  const times = new Map<string, number>()
  for (const entry of log.split('\x01')) {
    const [head = '', ...names] = entry.split('\n')
    const [hash = '', secs = ''] = head.split(' ')
    if (!hash || cut.has(hash)) continue
    const ms = Number(secs) * 1000
    if (!Number.isFinite(ms) || ms <= 0) continue
    for (const name of names) {
      if (!name || !name.startsWith(prefix)) continue
      const path = name.slice(prefix.length)
      // Newest commits come first: the first time seen is the last change
      if (!times.has(path)) times.set(path, ms)
    }
  }
  // Edited since the last commit: the file's own time is newer and right
  try {
    const status = await run(dir, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=no', '--', '.'])
    for (const rec of status.split('\0')) {
      if (rec.length < 4) continue
      const name = rec.slice(3)
      if (name.startsWith(prefix)) times.delete(name.slice(prefix.length))
    }
  } catch {
    // Keep the commit times
  }
  return times
}
