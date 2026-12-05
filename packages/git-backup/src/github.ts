/**
 * The parts of GitHub's REST API that backups need. It works from a browser
 * (api.github.com allows cross-origin requests with a token), so the web
 * app, desktop and mobile all back up the same way, with no git binary and
 * no proxy.
 */

export interface RepoRef {
  owner: string
  repo: string
  branch: string
}

export interface RepoInfo {
  fullName: string
  private: boolean
  defaultBranch: string
  canPush: boolean
  empty: boolean
}

export interface TreeEntry {
  path: string
  sha: string
  mode: string
  size?: number
}

export interface CommitInfo {
  sha: string
  message: string
  date: string
  url: string
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

const API = 'https://api.github.com'

function b64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

export function githubClient(token: string, ref: RepoRef, fetcher: typeof fetch = (...a) => fetch(...a)) {
  const base = `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`
  const call = async <T>(method: string, path: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<T> => {
    // Only ever api.github.com/repos/<owner>/<repo>: the token goes nowhere else
    const res = await fetcher(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, accept, 'x-github-api-version': '2022-11-28', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      const msg = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? ''
      throw new GitHubError(explain(res.status, msg), res.status)
    }
    if (accept.endsWith('.raw')) return new Uint8Array(await res.arrayBuffer()) as T
    return (res.status === 204 ? null : await res.json()) as T
  }
  const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

  return {
    ref,
    async info(): Promise<RepoInfo> {
      const r = await call<{ full_name: string; private: boolean; default_branch: string; permissions?: { push?: boolean }; size: number }>('GET', '')
      return { fullName: r.full_name, private: r.private, defaultBranch: r.default_branch, canPush: r.permissions?.push !== false, empty: r.size === 0 }
    },
    /** The branch's latest commit, or null for a branch that doesn't exist yet */
    async head(): Promise<string | null> {
      return (await this.headState()).sha
    },
    /** Like head(), and tells an empty repo (GitHub answers 409) from a missing branch (404) */
    async headState(): Promise<{ sha: string | null; empty: boolean }> {
      try {
        return { sha: (await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${encPath(ref.branch)}`)).object.sha, empty: false }
      } catch (e) {
        if (e instanceof GitHubError && e.status === 409) return { sha: null, empty: true }
        if (e instanceof GitHubError && e.status === 404) return { sha: null, empty: false }
        throw e
      }
    },
    async commitTree(commit: string): Promise<string> {
      return (await call<{ tree: { sha: string } }>('GET', `/git/commits/${commit}`)).tree.sha
    },
    async tree(sha: string): Promise<TreeEntry[]> {
      const r = await call<{ tree: (TreeEntry & { type: string })[]; truncated: boolean }>('GET', `/git/trees/${sha}?recursive=1`)
      if (r.truncated) throw new GitHubError('This repo has too many files to compare. Use a new, empty repo for backups.', 422)
      return r.tree.filter((e) => e.type === 'blob')
    },
    async blob(data: Uint8Array): Promise<string> {
      return (await call<{ sha: string }>('POST', '/git/blobs', { content: b64(data), encoding: 'base64' })).sha
    },
    async createTree(baseTree: string | null, entries: { path: string; mode: string; sha?: string | null; content?: string }[]): Promise<string> {
      return (
        await call<{ sha: string }>('POST', '/git/trees', {
          ...(baseTree ? { base_tree: baseTree } : {}),
          tree: entries.map((e) => ({ path: e.path, mode: e.mode, type: 'blob', ...(e.content !== undefined ? { content: e.content } : { sha: e.sha ?? null }) })),
        })
      ).sha
    },
    async createCommit(message: string, tree: string, parents: string[]): Promise<string> {
      return (await call<{ sha: string }>('POST', '/git/commits', { message, tree, parents })).sha
    },
    /** Move the branch. Fails (422) if someone else moved it first, unless forced. */
    async setHead(sha: string, create: boolean) {
      if (create) await call('POST', '/git/refs', { ref: `refs/heads/${ref.branch}`, sha })
      else await call('PATCH', `/git/refs/heads/${encPath(ref.branch)}`, { sha, force: false })
    },
    /** An empty repo has no git database yet: one file through the contents API starts it. */
    async initEmpty(message: string) {
      await call('PUT', `/contents/.hatch-backup`, { message, content: b64(new TextEncoder().encode('This repo holds backups of a Hatch vault.\n')), branch: ref.branch })
    },
    async history(path?: string, perPage = 30): Promise<CommitInfo[]> {
      const q = new URLSearchParams({ sha: ref.branch, per_page: String(perPage) })
      if (path) q.set('path', path)
      const r = await call<{ sha: string; html_url: string; commit: { message: string; committer: { date: string } } }[]>('GET', `/commits?${q}`)
      return r.map((c) => ({ sha: c.sha, message: c.commit.message, date: c.commit.committer.date, url: c.html_url }))
    },
    async fileAt(commit: string, path: string): Promise<Uint8Array | null> {
      try {
        return await call<Uint8Array>('GET', `/contents/${encPath(path)}?ref=${commit}`, undefined, 'application/vnd.github.raw')
      } catch (e) {
        if (e instanceof GitHubError && e.status === 404) return null
        throw e
      }
    },
  }
}

export type GitHubClient = ReturnType<typeof githubClient>

function explain(status: number, msg: string): string {
  if (status === 401) return 'GitHub didn’t accept the token. It may have expired.'
  if (status === 403 && /rate limit/i.test(msg)) return 'GitHub’s rate limit was reached. Backups will try again later.'
  if (status === 403) return 'The token can’t write to this repo. Give it “Contents: read and write”.'
  if (status === 404) return 'GitHub can’t find that repo, or the token can’t see it.'
  if (status === 422 && /fast forward/i.test(msg)) return 'The branch changed somewhere else.'
  return msg ? `GitHub said: ${msg}` : `GitHub request failed (${status})`
}

/** The id git gives a file's contents: sha1("blob <size>\0" + bytes) */
export async function gitBlobSha(data: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${data.length}\0`)
  const all = new Uint8Array(head.length + data.length)
  all.set(head)
  all.set(data, head.length)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', all))
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Accepts "owner/repo", "github.com/owner/repo" or a full URL */
export function parseRepo(input: string): { owner: string; repo: string } | null {
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com[/:])?([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/.exec(input.trim())
  return m ? { owner: m[1]!, repo: m[2]! } : null
}
