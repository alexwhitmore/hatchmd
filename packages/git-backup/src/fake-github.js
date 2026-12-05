// A tiny in-memory stand-in for the GitHub API endpoints that backups use.
// Plain JavaScript so browser tests can inject it into a page as is.

/**
 * What backups send: one shape covers every endpoint the fake answers
 * @typedef {{ content?: string, base_tree?: string, tree?: string | Entry[], parents?: string[], message?: string, ref?: string, sha?: string, force?: boolean, branch?: string }} Body
 * @typedef {{ tree: string, parents: string[], message: string, date: string }} Commit
 * @typedef {{ path: string, content?: string, sha?: string | null }} Entry
 */

/** @param {{ owner?: string, repo?: string, private?: boolean }} [opts] */
export function createFakeGitHub(opts = {}) {
  const repo = { owner: opts.owner ?? 'me', name: opts.repo ?? 'notes', private: opts.private ?? true }
  /** @type {Map<string, Uint8Array>} sha -> bytes */
  const blobs = new Map()
  /** @type {Map<string, Map<string, string>>} sha -> (path -> sha) */
  const trees = new Map()
  /** @type {Map<string, Commit>} */
  const commits = new Map()
  /** @type {Map<string, string>} branch -> sha */
  const refs = new Map()
  let n = 0
  /** @type {string[]} */
  const calls = []
  const id = () => (++n).toString(16).padStart(40, 'f')
  const enc = new TextEncoder()
  /** @param {Uint8Array} data */
  async function blobSha(data) {
    const head = enc.encode(`blob ${data.length}\0`)
    const all = new Uint8Array(head.length + data.length)
    all.set(head)
    all.set(data, head.length)
    const h = new Uint8Array(await crypto.subtle.digest('SHA-1', all))
    return [...h].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  const fromB64 = (/** @type {string | undefined} */ s) => Uint8Array.from(atob(s ?? ''), (c) => c.charCodeAt(0))
  const json = (/** @type {unknown} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  /**
   * @param {string | null | undefined} commit
   * @returns {Map<string, string>}
   */
  const filesAt = (commit) => trees.get(commits.get(commit ?? '')?.tree ?? '') ?? new Map([])
  /** @param {string} sha */
  const commitAt = (sha) => {
    const c = commits.get(sha)
    if (!c) throw new Error(`Fake GitHub has no commit ${sha}`)
    return c
  }

  /**
   * @param {string} method
   * @param {string} url
   * @param {Body} body
   */
  async function handle(method, url, body) {
    const u = new URL(url)
    const prefix = `/repos/${repo.owner}/${repo.name}`
    if (!u.pathname.startsWith(prefix)) return json({ message: 'Not Found' }, 404)
    const p = decodeURIComponent(u.pathname.slice(prefix.length))
    calls.push(`${method} ${p}`)
    if (method === 'GET' && p === '') return json({ full_name: `${repo.owner}/${repo.name}`, private: repo.private, default_branch: 'main', permissions: { push: true }, size: refs.size ? 1 : 0 })
    let m
    if (method === 'GET' && (m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) {
      if (!refs.size) return json({ message: 'Git Repository is empty.' }, 409)
      return refs.has(m[1]) ? json({ object: { sha: refs.get(m[1]) } }) : json({ message: 'Not Found' }, 404)
    }
    if (method === 'GET' && (m = /^\/git\/commits\/(\w+)$/.exec(p))) return json({ tree: { sha: commitAt(m[1]).tree } })
    if (method === 'GET' && (m = /^\/git\/trees\/(\w+)$/.exec(p))) {
      const t = trees.get(m[1]) ?? /** @type {Map<string, string>} */ (new Map())
      return json({ truncated: false, tree: [...t].map(([path, sha]) => ({ path, sha, mode: '100644', type: 'blob', size: blobs.get(sha)?.length ?? 0 })) })
    }
    if (method === 'POST' && p === '/git/blobs') {
      const data = fromB64(body.content)
      const sha = await blobSha(data)
      blobs.set(sha, data)
      return json({ sha }, 201)
    }
    if (method === 'POST' && p === '/git/trees') {
      const t = new Map(body.base_tree ? trees.get(body.base_tree) : [])
      for (const e of Array.isArray(body.tree) ? body.tree : []) {
        if (e.content !== undefined) {
          const data = enc.encode(e.content)
          const sha = await blobSha(data)
          blobs.set(sha, data)
          t.set(e.path, sha)
        } else if (e.sha === null) t.delete(e.path)
        else t.set(e.path, e.sha)
      }
      const sha = id()
      trees.set(sha, t)
      return json({ sha }, 201)
    }
    if (method === 'POST' && p === '/git/commits') {
      const sha = id()
      commits.set(sha, { tree: typeof body.tree === 'string' ? body.tree : '', parents: body.parents ?? [], message: body.message ?? '', date: new Date(Date.now() + n * 1000).toISOString() })
      return json({ sha }, 201)
    }
    if (method === 'POST' && p === '/git/refs') {
      const b = body.ref.replace('refs/heads/', '')
      if (refs.has(b)) return json({ message: 'Reference already exists' }, 422)
      refs.set(b, body.sha)
      return json({}, 201)
    }
    if (method === 'PATCH' && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) {
      const cur = refs.get(m[1])
      if (!body.force && !commitAt(body.sha ?? '').parents.includes(cur ?? '')) return json({ message: 'Update is not a fast forward' }, 422)
      refs.set(m[1], body.sha)
      return json({})
    }
    if (method === 'PUT' && (m = /^\/contents\/(.+)$/.exec(p))) {
      const data = fromB64(body.content)
      const sha = await blobSha(data)
      blobs.set(sha, data)
      const head = refs.get(body.branch)
      const t = new Map(head ? filesAt(head) : [])
      t.set(m[1], sha)
      const tsha = id()
      trees.set(tsha, t)
      const c = id()
      commits.set(c, { tree: tsha, parents: head ? [head] : [], message: body.message, date: new Date().toISOString() })
      refs.set(body.branch, c)
      return json({}, 201)
    }
    if (method === 'GET' && p === '/commits') {
      const path = u.searchParams.get('path')
      const out = []
      let c = refs.get(u.searchParams.get('sha') ?? 'main')
      while (c && out.length < Number(u.searchParams.get('per_page') ?? 30)) {
        const cm = commitAt(c)
        const parent = cm.parents[0]
        const touched = !path || (filesAt(c).get(path) ?? null) !== (parent ? (filesAt(parent).get(path) ?? null) : null)
        if (touched) out.push({ sha: c, html_url: `https://github.com/${repo.owner}/${repo.name}/commit/${c}`, commit: { message: cm.message, committer: { date: cm.date } } })
        c = parent
      }
      return json(out)
    }
    if (method === 'GET' && (m = /^\/contents\/(.+)$/.exec(p))) {
      const sha = filesAt(u.searchParams.get('ref')).get(m[1])
      return sha ? new Response(blobs.get(sha), { status: 200 }) : json({ message: 'Not Found' }, 404)
    }
    return json({ message: `Fake GitHub has no ${method} ${p}` }, 501)
  }

  return {
    repo,
    calls,
    /** Files on the branch now: path -> text */
    files(branch = 'main') {
      const c = refs.get(branch)
      if (!c) return {}
      return Object.fromEntries([...filesAt(c)].map(([path, sha]) => [path, new TextDecoder().decode(blobs.get(sha) ?? new Uint8Array())]))
    },
    commitCount(branch = 'main') {
      let c = refs.get(branch)
      let k = 0
      while (c) {
        k++
        c = commitAt(c).parents[0]
      }
      return k
    },
    /**
     * @param {string | Request} input
     * @param {{ method?: string, headers?: Record<string, string>, body?: string }} [init]
     */
    async fetch(input, init = {}) {
      const url = typeof input === 'string' ? input : input.url
      if (!(init.headers?.authorization ?? '').startsWith('Bearer ')) return json({ message: 'Requires authentication' }, 401)
      return handle(init.method ?? 'GET', url, init.body ? /** @type {Body} */ (JSON.parse(init.body)) : {})
    },
  }
}
