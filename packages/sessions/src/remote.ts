/** Which repo a clone is, the same on every computer: its origin remote */

/**
 * A remote URL as host/owner/name, so two clones of one repo match on any
 * computer: `git@github.com:a/b.git`, `https://x@github.com/a/b` and
 * `ssh://git@github.com:22/A/B.git` are all `github.com/a/b`
 */
export function repoKey(url: string): string {
  const u = url.trim().replace(/^"(.*)"$/, '$1')
  let m = /^[\w.-]+@([\w.-]+):(?!\d+\/)\/?(.+?)(?:\.git)?\/?$/.exec(u)
  if (!m) m = /^(?:ssh|https?|git):\/\/(?:[^@/]+@)?([\w.-]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(u)
  if (!m) return ''
  const path = m[2]!.replace(/^\/+/, '')
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(path)) return ''
  // Hosts like GitHub ignore case in owner and name, so A/B and a/b are one repo
  return `${m[1]!}/${path}`.toLowerCase()
}

/** The origin remote's URL in a git config file */
export function originUrl(config: string): string {
  const at = config.search(/^\s*\[remote\s+"origin"\]\s*$/m)
  if (at < 0) return ''
  const rest = config.slice(at).split('\n').slice(1)
  for (const line of rest) {
    if (/^\s*\[/.test(line)) break
    const m = /^\s*url\s*=\s*(.+?)\s*$/.exec(line)
    if (m) return m[1]!
  }
  return ''
}
