// Fleet: the machines on your tailnet and your GitHub runners, live in a note.
//
// A complete Hatch community plugin, written to be read and copied. It uses the data hooks:
//   ctx.data.addSource   answers JSON that components and charts show
//   ctx.data.addAction   buttons in those components snooze a machine or re-run a failed run
//   ctx.local.run        the commands manifest.json lists: tailscale and ssh, no shell
//   ctx.local.fetch      GitHub's API with the token you add in Settings, Plugins (Fleet never sees it)
//   ctx.site             the two components the dashboard is made of
//
// Plain ES module, no build step, no imports. Every source takes `sample=yes`, which answers
// made-up numbers, so the dashboard also works on the web and before anything is set up.
// AGENTS.md beside it has what each source answers.

const HOUR = 3_600_000
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
/** Machines read over SSH at most, and how long all of them may take (a source has 20 s) */
const SSH_MAX = 12
const SSH_DEADLINE = 10_000
/** Commands and requests at once. Hatch allows a plugin 4, and two sources can read together */
const AT_ONCE = 2
/** Runs in progress whose jobs are read, to say what each runner is doing (one request each, every minute) */
const JOBS_RUNS = 3

const OS_NAMES = { linux: 'Linux', macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android', freebsd: 'FreeBSD' }

/** Why a machine's figures couldn't be read, in words that say what to do */
function sshProblem(r) {
  const err = String(r.stderr || '')
  if (/host key verification failed/i.test(err)) return 'SSH doesn\'t know this host yet: connect once in Terminal to accept its key'
  if (/permission denied/i.test(err)) return 'SSH refused the login: add your key to this machine'
  if (/could not resolve|timed out|no route|connection refused/i.test(err)) return 'SSH couldn\'t reach it'
  return r.code === 255 ? 'SSH didn\'t answer' : err.trim().split('\n')[0].slice(0, 80) || 'Reading its figures failed'
}

/** "12 GB", "1.4 TB" */
function gb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const g = bytes / 1e9
  return g >= 1000 ? `${(g / 1000).toFixed(1)} TB` : g >= 10 ? `${Math.round(g)} GB` : `${g.toFixed(1)} GB`
}

/** "in 3d", "in 5h", or "" once it's past */
function until(iso) {
  const s = (Date.parse(iso) - Date.now()) / 1000
  if (!Number.isFinite(s) || s <= 0) return ''
  return s < 129_600 ? `in ${Math.max(1, Math.round(s / 3600))}h` : `in ${Math.round(s / 86_400)}d`
}

/** "3m ago", "2h ago", "5d ago" */
function ago(iso) {
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t < 86_400_000) return ''
  const s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 90) return 'just now'
  if (s < 5400) return `${Math.round(s / 60)}m ago`
  if (s < 129_600) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86_400)}d ago`
}

/**
 * What `stats` prints. Linux: /proc/loadavg, nproc, free's Mem line, df's line.
 * A Mac: sysctl's "{ 1.2 1.1 1.0 }", cores and memory bytes, then vm_stat, then df's line.
 */
function parseStats(out) {
  const lines = out.trim().split('\n')
  const round = (x) => (Number.isFinite(x) ? Math.round(x) : undefined)
  const df = lines.at(-1)?.trim().split(/\s+/) ?? []
  const pct = Number((df[4] ?? '').replace('%', ''))
  const freeKb = Number(df[3])
  let load, n, total, used
  if (lines[0]?.trim().startsWith('{')) {
    load = Number(lines[0].trim().split(/\s+/)[1])
    n = Number(lines[1]) || 1
    total = Number(lines[2])
    const vm = lines.slice(3).join('\n')
    const pages = (label) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(vm)?.[1] ?? NaN)
    const page = Number(/page size of (\d+)/.exec(vm)?.[1] ?? 4096)
    // What Activity Monitor calls Memory Used: app memory, wired and compressed
    used = (pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page
  } else {
    load = Number((lines[0] ?? '').split(' ')[0])
    n = Number(lines[1]) || 1
    ;[, total, used] = (lines[2] ?? '').trim().split(/\s+/).map(Number)
  }
  return { cpu: round(Math.min(100, (load / n) * 100)), mem: total ? round(Math.min(100, (used / total) * 100)) : undefined, disk: round(pct), free: gb(freeKb * 1024) }
}

/** Made-up machines that drift a little every read, so the sample looks alive */
function sampleHosts() {
  const t = Date.now() / 60_000
  const wave = (i, base, spread) => Math.round(Math.min(99, Math.max(1, base + spread * Math.sin(t / 3 + i))))
  const names = ['ci-runner-1', 'ci-runner-2', 'ci-runner-3', 'build-arm-1', 'staging-db', 'laptop']
  return names.map((name, i) => {
    const online = name !== 'build-arm-1'
    return {
      name,
      os: name === 'laptop' ? 'macOS' : 'Linux',
      online,
      ip: `100.101.${10 + i}.${20 + i * 7}`,
      seen: online ? 'now' : '3h ago',
      ...(online ? { cpu: wave(i, i === 1 ? 74 : 35, 8), mem: wave(i + 2, 48, 10), disk: i === 4 ? 93 : wave(i + 4, 41, 4), free: i === 4 ? '14 GB' : '' } : {}),
      ...(name === 'laptop' ? { keySoon: 'in 3d' } : {}),
    }
  })
}

function sampleRunners() {
  const t = Math.floor(Date.now() / 30_000)
  const runners = ['ci-runner-1', 'ci-runner-2', 'ci-runner-3', 'build-arm-1'].map((name, i) => ({
    name,
    status: name === 'build-arm-1' ? 'offline' : 'online',
    // The machine that's working hardest is the one running a job
    busy: name === 'ci-runner-2' || (name === 'ci-runner-3' && t % 2 === 0),
    labels: name.startsWith('build-arm') ? 'self-hosted, linux, arm64' : 'self-hosted, linux, x64',
  })).map((r) => ({ ...r, job: r.busy ? (r.name === 'ci-runner-2' ? 'CI · test (node 22)' : 'Deploy · build') : '' }))
  const failed = [
    { id: 9001, name: 'test', branch: 'main', ago: '12m ago' },
    { id: 8994, name: 'e2e', branch: 'fix-login', ago: '1h ago' },
  ]
  return { runners, failed, queued: 1 }
}

function sampleRuns() {
  const now = new Date()
  return Array.from({ length: 12 }, (_, i) => {
    const at = new Date(now.getTime() - (11 - i) * HOUR)
    return { at: `${String(at.getHours()).padStart(2, '0')}:00`, started: 6 + ((i * 7) % 9), failed: i % 4 === 1 ? 2 : i % 5 === 3 ? 1 : 0 }
  })
}

export default {
  activate(ctx) {
    const sample = (params) => params.sample === 'yes'
    const snoozed = () => ctx.settings.get('snoozed', {})
    /** Snoozes still running, so the list doesn't grow forever */
    const current = () => Object.fromEntries(Object.entries(snoozed()).filter(([, until]) => until > Date.now()))

    // Every ctx.local call goes through one queue, so the plugin stays under Hatch's limit
    let running = 0
    const queue = []
    function queued(fn) {
      return new Promise((resolve, reject) => {
        queue.push(() => fn().then(resolve, reject))
        next()
      })
    }
    function next() {
      while (running < AT_ONCE && queue.length) {
        running++
        queue.shift()().finally(() => {
          running--
          next()
        })
      }
    }
    const run = (name, args) => queued(() => ctx.local.run(name, args))
    /** Each machine's last good figures: a missed read keeps them, marked with their age, for 15 minutes */
    const lastGood = new Map()
    const STALE_MAX = 15 * 60_000
    const isSnoozed = (host) => (snoozed()[host] ?? 0) > Date.now()
    /** Why real data can't be read here, or nothing */
    const notHere = () => (ctx.local.available ? '' : 'Fleet reads your machines in the Hatch desktop app. Set sample to yes to see made-up ones here')

    async function gh(path, init = {}) {
      if (!(await ctx.local.hasSecret('github'))) throw new Error('Add your GitHub token under Fleet in Settings, Plugins')
      const r = await queued(() => ctx.local.fetch(`https://api.github.com${path}`, { secret: 'github', headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }, ...init }))
      if ((r.status === 403 || r.status === 429) && /rate limit/i.test(r.text)) throw new Error('GitHub\'s rate limit for this token is used up. It resets within the hour')
      if (r.status === 401 || r.status === 403) throw new Error(`GitHub refused the token (${r.status}). It needs access to this repository's Actions and Administration`)
      if (r.status === 404) throw new Error('GitHub has no such repository, or the token can\'t see it')
      if (r.status >= 400) throw new Error(`GitHub answered ${r.status}`)
      return r.text ? JSON.parse(r.text) : null
    }
    const repoOf = (params) => {
      if (!REPO.test(params.repo ?? '')) throw new Error('Set repo to owner/name, like acme/app')
      return params.repo
    }

    /** This Mac, read without SSH: sysctl, vm_stat and df, in the shape `stats` prints */
    async function hereStats() {
      const outs = []
      for (const name of ['macload', 'macmemory', 'macdisk']) {
        const r = await run(name, {})
        if (r.code !== 0) throw new Error(r.stderr.split('\n')[0] || `${name} didn't answer`)
        outs.push(r.stdout.trim())
      }
      return parseStats(outs.join('\n'))
    }

    /** Read machines over SSH, a few at a time, until the deadline. One that doesn't answer keeps its place, without numbers */
    async function withStats(hosts) {
      const todo = hosts.filter((h) => h.online && (h.os === 'Linux' || h.os === 'macOS') && h.ssh).slice(0, SSH_MAX)
      const end = Date.now() + SSH_DEADLINE
      const self = hosts.find((h) => h.self && h.os === 'macOS')
      await Promise.all([
        ...todo.map(async (h) => {
          // Waiting its turn past the deadline: not started at all
          const r = await queued(() => (Date.now() > end ? Promise.resolve(null) : ctx.local.run('stats', { host: h.ssh }))).then(
            (x) => x,
            (e) => ({ code: -1, stderr: e.message }),
          )
          if (r?.code === 0) {
            const stats = parseStats(r.stdout)
            lastGood.set(h.name, { stats, at: Date.now() })
            return Object.assign(h, stats)
          }
          h.problem = r ? sshProblem(r) : 'Not read in time'
          const last = lastGood.get(h.name)
          if (last && Date.now() - last.at < STALE_MAX) {
            Object.assign(h, last.stats)
            h.problem += `, figures from ${ago(new Date(last.at).toISOString())}`
          }
        }),
        // Self is the machine Hatch runs on, so a Mac reads its own numbers without SSH
        self
          ? hereStats().then(
              (x) => Object.assign(self, x),
              () => {},
            )
          : null,
      ])
      return hosts
    }

    /** Fill in what the components show: counts, snoozes, and the warning a machine needs */
    function summarize(hosts, isSample) {
      for (const h of hosts) {
        h.snoozed = isSnoozed(h.name)
        // Offline has its own count: a sleeping laptop or phone isn't something to fix, so it isn't a warning
        h.warning = !h.online
          ? ''
          : h.disk >= 90
            ? `Disk almost full${h.free ? `, ${h.free} free` : ''}`
            : h.mem >= 90
              ? 'Memory almost full'
              : h.keyExpired
                ? 'Tailscale key expired: sign this machine in again'
                : h.keySoon
                  ? `Tailscale key expires ${h.keySoon}`
                  : (h.problem ?? '')
        h.alert = !!h.warning && !h.snoozed
        h.quiet = h.snoozed && !!h.warning
        h.dot = !h.online ? 'off' : h.alert ? 'warn' : 'on'
        h.row = !h.online ? 'off' : 'on'
        h.status = !h.online ? (h.seen ? `Offline, seen ${h.seen}` : 'Offline') : h.warning ? (h.snoozed ? `${h.warning} · snoozed` : h.warning) : 'Healthy'
        h.tone = !h.online ? 'off' : h.alert ? 'warn' : h.quiet ? 'quiet' : 'ok'
        h.note = h.tone !== 'ok'
        h.hasStats = typeof h.cpu === 'number'
        for (const k of ['cpu', 'mem', 'disk']) h[`${k}Level`] = h[k] >= 90 && !h.snoozed ? 'hot' : 'ok'
        delete h.ssh
        delete h.self
        delete h.keyExpired
        delete h.keySoon
      }
      const online = hosts.filter((h) => h.online).length
      // Columns the list needs: meters only when some machine has figures, buttons only when one has a warning
      const layout = [hosts.some((h) => h.hasStats) ? '' : 'no-stats', hosts.some((h) => h.warning) ? '' : 'no-actions'].filter(Boolean).join(' ') || 'full'
      const warnings = hosts.filter((h) => h.alert).length
      return { hosts, online, offline: hosts.length - online, warnings, layout, isSample }
    }

    ctx.subscriptions.push(
      ctx.data.addSource({
        name: 'hosts',
        title: 'Machines on your tailnet',
        description: 'From tailscale status, with load, memory and disk read over SSH when stats=yes. sample=yes answers made-up machines',
        async read(params) {
          if (sample(params)) return summarize(sampleHosts(), true)
          if (notHere()) throw new Error(notHere())
          const r = await run('tailnet')
          if (r.code !== 0) throw new Error((r.stderr || 'tailscale status failed').trim().slice(0, 160))
          const status = JSON.parse(r.stdout)
          // Peer is an object keyed by node key, not a list
          const peers = [status.Self, ...Object.values(status.Peer ?? {})].filter(Boolean)
          const hosts = peers.map((p) => ({
            // Phones report "localhost" as their host name: the first part of the DNS name is the one people see in Tailscale
            name: String(p.DNSName ?? '').split('.')[0] || p.HostName,
            os: OS_NAMES[String(p.OS ?? '').toLowerCase()] ?? String(p.OS ?? ''),
            online: p === status.Self || !!p.Online,
            ip: (p.TailscaleIPs ?? [])[0] ?? '',
            seen: p === status.Self || p.Online ? 'now' : ago(p.LastSeen),
            // Only names tailscale itself gave go to ssh: never a value from a note
            self: p === status.Self,
            // A machine whose key expires drops off the tailnet: say so a week ahead. Machines with expiry turned off have none
            ...(p.KeyExpiry ? { keyExpired: Date.parse(p.KeyExpiry) <= Date.now(), keySoon: Date.parse(p.KeyExpiry) - Date.now() < 7 * 86_400_000 ? until(p.KeyExpiry) : '' } : {}),
            ssh: p === status.Self ? '' : String(p.DNSName ?? '').replace(/\.$/, ''),
          }))
          hosts.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
          return summarize(params.stats === 'no' ? hosts : await withStats(hosts), false)
        },
      }),

      ctx.data.addSource({
        name: 'runners',
        title: 'Self-hosted GitHub runners',
        description: "A repository's self-hosted runners and its latest failed runs. repo=owner/name. sample=yes answers made-up ones",
        async read(params) {
          if (sample(params)) {
            const s = sampleRunners()
            return { ...s, ...counts(s.runners), isSample: true }
          }
          if (notHere()) throw new Error(notHere())
          const repo = repoOf(params)
          const [r, runs, active, waiting] = await Promise.all([
            gh(`/repos/${repo}/actions/runners?per_page=100`),
            gh(`/repos/${repo}/actions/runs?status=failure&per_page=5`),
            gh(`/repos/${repo}/actions/runs?status=in_progress&per_page=${JOBS_RUNS}`),
            gh(`/repos/${repo}/actions/runs?status=queued&per_page=1`),
          ])
          // Which job each runner is on, from the jobs of the runs in progress. A queued job inside a running run waits too
          const jobs = (await Promise.all((active.workflow_runs ?? []).map((run) => gh(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`).then((j) => (j.jobs ?? []).map((job) => ({ ...job, workflow: run.name })))))).flat()
          const doing = new Map(jobs.filter((j) => j.status === 'in_progress' && j.runner_name).map((j) => [j.runner_name, `${j.workflow} · ${j.name}`]))
          const queuedJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'waiting').length
          const runners = (r.runners ?? []).map((x) => ({ name: x.name, status: x.status, busy: !!x.busy, labels: (x.labels ?? []).map((l) => l.name).join(', '), job: (x.busy && doing.get(x.name)) || '' }))
          const failed = (runs.workflow_runs ?? []).map((x) => ({ id: x.id, name: x.name, branch: x.head_branch, ago: ago(x.updated_at) }))
          return { failed, queued: (waiting.total_count ?? 0) + queuedJobs, ...counts(runners), isSample: false }
        },
      }),

      // Public: any chart in the vault can read it, since it only reads
      ctx.data.addSource({
        name: 'runs',
        title: 'Workflow runs per hour',
        description: "A repository's workflow runs started and failed in each of the last 12 hours (its latest 100 runs). repo=owner/name. sample=yes answers made-up ones",
        public: true,
        async read(params) {
          if (sample(params)) return runsAnswer(sampleRuns(), true)
          if (notHere()) throw new Error(notHere())
          const repo = repoOf(params)
          const since = new Date(Date.now() - 12 * HOUR)
          const runs = await gh(`/repos/${repo}/actions/runs?per_page=100&created=${encodeURIComponent(`>=${since.toISOString()}`)}`)
          const hours = Array.from({ length: 12 }, (_, i) => {
            const at = new Date(since.getTime() + (i + 1) * HOUR)
            return { at: `${String(at.getHours()).padStart(2, '0')}:00`, started: 0, failed: 0, t: at.getTime() }
          })
          for (const run of runs.workflow_runs ?? []) {
            const h = hours.find((x) => Date.parse(run.created_at) < x.t)
            if (!h) continue
            h.started++
            if (run.conclusion === 'failure') h.failed++
          }
          return runsAnswer(hours.map(({ t, ...h }) => h), false)
        },
      }),

      ctx.data.addAction({
        name: 'snooze',
        title: 'Snooze this machine’s warning for an hour',
        run({ host }) {
          ctx.settings.set('snoozed', { ...current(), [String(host)]: Date.now() + HOUR })
        },
      }),
      ctx.data.addAction({
        name: 'unsnooze',
        title: 'Show this machine’s warning again now',
        run({ host }) {
          const next = current()
          delete next[String(host)]
          ctx.settings.set('snoozed', next)
        },
      }),
      ctx.data.addAction({
        name: 'rerun',
        title: 'Re-run the failed jobs',
        confirm: 'Re-run the failed jobs of run {run} in {repo}?',
        async run(params) {
          if (params.sample === 'yes') return
          const repo = repoOf(params)
          if (!/^\d{1,15}$/.test(params.run ?? '')) throw new Error('That isn’t a run')
          await gh(`/repos/${repo}/actions/runs/${params.run}/rerun-failed-jobs`, { method: 'POST' })
        },
      }),

      ctx.site.addComponent({ name: 'fleet-hosts', source: HOSTS }),
      ctx.site.addComponent({ name: 'fleet-runners', source: RUNNERS }),
      ctx.site.addComponent({ name: 'fleet-runs', source: RUNS }),
    )
  },
}

/** Each hour as a stack: passed under failed, as percents of the busiest hour, plus the totals */
function runsAnswer(hours, isSample) {
  const max = Math.max(1, ...hours.map((h) => h.started))
  const pct = (n) => Math.round((n / max) * 100)
  return {
    isSample,
    started: hours.reduce((a, h) => a + h.started, 0),
    failed: hours.reduce((a, h) => a + h.failed, 0),
    hours: hours.map((h) => ({ ...h, passed: h.started - h.failed, passPct: pct(h.started - h.failed), failPct: pct(h.failed) })),
  }
}

function counts(list) {
  const runners = list.map((r) => {
    const online = r.status === 'online'
    return { ...r, online, row: online ? 'on' : 'off', state: online ? 'Idle' : 'Offline', dot: !online ? 'off' : r.busy ? 'on' : 'idle' }
  })
  const online = runners.filter((r) => r.status === 'online')
  const busy = online.filter((r) => r.busy).length
  return { runners, online: online.length, busy, idle: online.length - busy, offline: runners.length - online.length }
}

// -- The components the dashboard is made of ------------------------------------------------
// Plain component files (docs/components.md), checked like any other. Only these, the
// plugin's own, may read its hosts and runners sources.

/** What both components share, so they read as one dashboard (Hatch's own button, type and spacing) */
const BASE = `  .fleet { overflow: hidden; border: 1px solid var(--h-border); border-radius: var(--h-radius); background: var(--h-bg); font-family: var(--h-font-ui); font-size: var(--h-text-ui); line-height: 1.35; }
  .sum { display: flex; flex-wrap: wrap; align-items: center; gap: var(--h-space-3); min-height: 44px; padding: var(--h-space-2) var(--h-space-4); border-bottom: 1px solid var(--h-border); background: var(--h-surface); font-size: var(--h-text-sm); color: var(--h-text-muted); }
  .sum strong { color: var(--h-text); font-weight: var(--h-weight-medium); font-variant-numeric: tabular-nums; }
  .title { margin: 0 var(--h-space-2) 0 0; font-size: var(--h-text-base); font-weight: var(--h-weight-medium); color: var(--h-text); }
  .pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid var(--h-border); border-radius: var(--h-radius-xs); background: var(--h-bg); color: var(--h-text-muted); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); line-height: 1.4; }
  .pill.warn { border-color: var(--h-warning-border); background: var(--h-warning-bg); color: var(--h-warning); }
  .pill.warn strong { color: var(--h-warning); }
  .zero, .zero strong { color: var(--h-text-faint); }
  .tag { margin-left: auto; color: var(--h-text-faint); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row { min-height: 48px; padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); }
  .row:last-child { border-bottom: 0; }
  .row:not(.head):hover { background: var(--h-surface-hover); }
  .row { transition: background var(--h-dur-1) var(--h-ease); }
  .row.off .name strong { color: var(--h-text-muted); }
  .who { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .name { display: flex; align-items: center; gap: var(--h-space-2); min-width: 0; }
  .name strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--h-text-base); font-weight: var(--h-weight-medium); }
  .sub { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--h-space-2); padding-left: calc(8px + var(--h-space-2)); min-width: 0; }
  .sub small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--h-text-sm); color: var(--h-text-muted); }
  .meta { font-variant-numeric: tabular-nums; }
  .mono { font-family: var(--h-font-mono); font-size: var(--h-text-xs); }
  .dot { flex: none; box-sizing: border-box; width: 8px; height: 8px; border-radius: 50%; background: var(--h-text-decorative); }
  .dot.on { background: var(--h-success); }
  .dot.warn { background: var(--h-warning); }
  .btn { position: relative; display: inline-flex; align-items: center; justify-content: center; height: var(--h-control-sm); padding: 0 10px; border: 0; border-radius: var(--h-radius-sm); background: var(--h-surface-elevated); box-shadow: var(--h-shadow-button); color: var(--h-text); font-size: var(--h-text-sm); font-weight: var(--h-weight-medium); white-space: nowrap; cursor: pointer; transition: background var(--h-dur-1) var(--h-ease), transform var(--h-dur-1) var(--h-ease); }
  .btn:hover { background: var(--h-surface-hover); }
  .btn:active { transform: scale(0.97); }
  .btn:focus-visible { outline: none; box-shadow: var(--h-focus-ring); }
  .btn.quiet { background: transparent; box-shadow: none; color: var(--h-text-muted); }
  .btn.quiet:hover { background: var(--h-surface-active); color: var(--h-text); }
  .wait { margin: 0; padding: var(--h-space-4); font-size: var(--h-text-sm); color: var(--h-text-muted); }
  @media (pointer: coarse) { .btn::after { content: ""; position: absolute; inset: -9px; } }`

const HOSTS = `title: Fleet machines
description: The machines on your tailnet, with load, memory and disk.
icon: 🖥
keywords: tailscale servers hosts machines fleet ssh
keys:
  stats:
    type: enum
    values: [yes, no]
    default: yes
    doc: Read load, memory and disk over SSH
  sample:
    type: enum
    values: [no, yes]
    default: no
    doc: Show made-up machines
data:
  source: fleet/hosts?stats={{stats}}&sample={{sample}}
  every: 30s
  keys:
    online: { type: number }
    offline: { type: number }
    warnings: { type: number }
    layout: { type: text }
    isSample: { type: boolean }
    hosts:
      type: items
      keys:
        name: { type: text }
        os: { type: text }
        ip: { type: text }
        online: { type: boolean }
        seen: { type: text }
        cpu: { type: number }
        mem: { type: number }
        disk: { type: number }
        warning: { type: text }
        snoozed: { type: boolean }
        quiet: { type: boolean }
        alert: { type: boolean }
        dot: { type: text }
        row: { type: text }
        status: { type: text }
        tone: { type: text }
        note: { type: boolean }
        hasStats: { type: boolean }
        cpuLevel: { type: text }
        memLevel: { type: text }
        diskLevel: { type: text }
example: |
  sample: yes
template: |
  <section class="fleet" aria-label="Machines">
    {{#if @data}}
    <header class="sum">
      <h3 class="title">Machines</h3>
      <span><strong>{{online}}</strong> online</span>
      <span><strong>{{offline}}</strong> offline</span>
      {{#if warnings}}<span class="pill warn"><strong>{{warnings}}</strong> need a look</span>{{else}}<span class="zero"><strong>0</strong> need a look</span>{{/if}}
      {{#if isSample}}<span class="tag">Sample data</span>{{/if}}
    </header>
    {{#if hosts}}
    <div class="box">
    <ul class="rows {{layout}}">
      <li class="row head" aria-hidden="true"><span>Machine</span><span>Status</span><span class="m">CPU</span><span class="m">Memory</span><span class="m">Disk</span><span></span></li>
      {{#each hosts}}
      <li class="row {{row}}">
        <div class="who">
          <span class="name"><span class="dot {{dot}}" aria-hidden="true"></span><strong>{{name}}</strong></span>
          <span class="sub">
            <small class="meta">{{os}} · <span class="mono">{{ip}}</span></small>
            {{#if note}}<small class="note {{tone}}">{{status}}</small>{{/if}}
          </span>
        </div>
        <span class="status {{tone}}">{{status}}</span>
        <div class="meters">
          {{#if hasStats}}
          <span class="meter {{cpuLevel}}"><small><span>CPU</span><b>{{cpu}}%</b></small><span class="track"><span class="fill" data-hb-percent="{{cpu}}" aria-label="CPU"></span></span></span>
          <span class="meter {{memLevel}}"><small><span>Memory</span><b>{{mem}}%</b></small><span class="track"><span class="fill" data-hb-percent="{{mem}}" aria-label="Memory"></span></span></span>
          <span class="meter {{diskLevel}}"><small><span>Disk</span><b>{{disk}}%</b></small><span class="track"><span class="fill" data-hb-percent="{{disk}}" aria-label="Disk"></span></span></span>
          {{else}}
          <span class="meter none"></span><span class="meter none"></span><span class="meter none"></span>
          {{/if}}
        </div>
        <div class="act">
          {{#if warning}}
            {{#if snoozed}}
            <button class="btn quiet" data-hb-action="fleet/unsnooze?host={{name}}" aria-label="Show the warning for {{name}} again">Unsnooze</button>
            {{else}}
            <button class="btn quiet" data-hb-action="fleet/snooze?host={{name}}" aria-label="Snooze the warning for {{name}}">Snooze 1h</button>
            {{/if}}
          {{/if}}
        </div>
      </li>
      {{/each}}
    </ul>
    </div>
    {{else}}
    <p class="wait">No machines on this tailnet yet.</p>
    {{/if}}
    {{else}}
    <p class="wait">Reading your machines.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .box { container-type: inline-size; }
  .row { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 2fr) auto; align-items: center; gap: var(--h-space-4); }
  .row.head, .status { display: none; }
  .rows.no-actions .row { grid-template-columns: minmax(0, 1.2fr) minmax(0, 2fr); }
  .rows.no-stats .row { grid-template-columns: minmax(0, 1fr) auto; }
  .rows.no-stats.no-actions .row { grid-template-columns: minmax(0, 1fr); }
  .rows.no-stats .meters, .rows.no-actions .act { display: none; }
  .sub .note { white-space: normal; overflow: visible; }
  .note.warn { color: var(--h-warning); font-weight: var(--h-weight-medium); }
  .note.off, .note.quiet { color: var(--h-text-faint); }
  .meters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--h-space-4); }
  .meter { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .meter small { display: flex; justify-content: space-between; align-items: baseline; gap: var(--h-space-1); color: var(--h-text-faint); font-size: var(--h-text-sm); }
  .meter b { font-weight: var(--h-weight-medium); color: var(--h-text-muted); font-variant-numeric: tabular-nums; }
  .meter.hot b { color: var(--h-warning); }
  .meter.none { visibility: hidden; }
  .track { height: 4px; border-radius: 2px; background: var(--h-surface-active); overflow: hidden; }
  .fill { display: block; height: 100%; width: var(--hb-percent); border-radius: inherit; background: var(--h-border-control); }
  .meter.hot .fill { background: var(--h-warning); }
  .act { display: flex; justify-content: flex-end; }
  @container (min-width: 860px) {
    .row, .rows.no-actions .row, .rows.no-stats .row, .rows.no-stats.no-actions .row { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1.9fr) repeat(3, minmax(0, 1fr)) 92px; gap: var(--h-space-6); }
    .row.head { display: grid; min-height: 0; padding-top: var(--h-space-2); padding-bottom: var(--h-space-2); background: var(--h-bg); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); color: var(--h-text-faint); }
    .row.head .m { text-align: right; }
    .status { display: block; min-width: 0; font-size: var(--h-text-sm); color: var(--h-text-muted); }
    .status.warn { color: var(--h-warning); font-weight: var(--h-weight-medium); }
    .status.off, .status.quiet { color: var(--h-text-faint); }
    .sub .note { display: none; }
    .meters, .rows.no-stats .meters { display: contents; }
    .meter { flex-direction: row-reverse; align-items: center; gap: var(--h-space-3); }
    .meter small { flex: none; width: 36px; justify-content: flex-end; }
    .meter small span { display: none; }
    .meter .track { flex: 1; }
    .rows.no-actions .act { display: flex; }
  }
  @media (max-width: 640px) {
    .row, .rows.no-actions .row { grid-template-columns: minmax(0, 1fr) auto; row-gap: var(--h-space-3); }
    .meters { grid-column: 1 / -1; grid-row: 2; padding-left: calc(8px + var(--h-space-2)); }
    .meters:has(.none) { display: none; }
    .act { grid-column: 2; grid-row: 1; }
  }
`

const RUNNERS = `title: Fleet runners
description: A repository's self-hosted GitHub runners, and the runs that failed.
icon: ⚙
keywords: github actions runners ci jobs fleet
keys:
  repo:
    type: text
    required: true
    doc: The repository, like acme/app
  sample:
    type: enum
    values: [no, yes]
    default: no
    doc: Show made-up runners
data:
  source: fleet/runners?repo={{repo}}&sample={{sample}}
  every: 1m
  keys:
    busy: { type: number }
    idle: { type: number }
    queued: { type: number }
    offline: { type: number }
    isSample: { type: boolean }
    runners:
      type: items
      keys:
        name: { type: text }
        state: { type: text }
        online: { type: boolean }
        dot: { type: text }
        busy: { type: boolean }
        labels: { type: text }
        job: { type: text }
        row: { type: text }
    failed:
      type: items
      keys:
        id: { type: text }
        name: { type: text }
        branch: { type: text }
        ago: { type: text }
example: |
  repo: acme/app
  sample: yes
template: |
  <section class="fleet" aria-label="Runners for {{repo}}">
    {{#if @data}}
    <header class="sum">
      <h3 class="title">Runners</h3>
      <span><strong>{{busy}}</strong> busy</span>
      <span><strong>{{idle}}</strong> idle</span>
      <span><strong>{{offline}}</strong> offline</span>
      {{#if queued}}<span class="pill"><strong>{{queued}}</strong> queued</span>{{else}}<span class="zero"><strong>0</strong> queued</span>{{/if}}
      {{#if isSample}}<span class="tag">Sample data</span>{{/if}}
    </header>
    <div class="box"><div class="panes">
    <div class="pane">
    <h4>Runners <span class="count">{{runners.count}}</span></h4>
    {{#if runners}}
    <ul class="rows">
      {{#each runners}}
      <li class="row {{row}}">
        <div class="who">
          <span class="name"><span class="dot {{dot}}" aria-hidden="true"></span><strong>{{name}}</strong></span>
          <span class="sub">{{#if job}}<small class="job">{{job}}</small>{{else}}<small class="meta">{{labels}}</small>{{/if}}</span>
        </div>
        {{#if busy}}<span class="state busy">Busy</span>{{else}}{{#if online}}<span class="state">{{state}}</span>{{else}}<span class="state off">{{state}}</span>{{/if}}{{/if}}
      </li>
      {{/each}}
    </ul>
    {{else}}
    <p class="wait">No self-hosted runners for {{repo}}.</p>
    {{/if}}
    </div>
    <div class="pane">
    {{#if failed}}
    <h4>Failed lately <span class="count">{{failed.count}}</span></h4>
    <ul class="rows">
      {{#each failed}}
      <li class="row">
        <div class="who">
          <span class="name"><span class="dot bad" aria-hidden="true"></span><strong>{{name}}</strong></span>
          <span class="sub"><small class="meta"><span class="mono">{{branch}}</span> · {{ago}}</small></span>
        </div>
        <button class="btn" data-hb-action="fleet/rerun?repo={{repo}}&run={{id}}&sample={{sample}}" aria-label="Re-run {{name}} on {{branch}}">Re-run</button>
      </li>
      {{/each}}
    </ul>
    {{else}}
    <h4>Failed lately <span class="count">0</span></h4>
    <p class="wait">Nothing failed lately.</p>
    {{/if}}
    </div>
    </div></div>
    {{else}}
    <p class="wait">Reading the runners for {{repo}}.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--h-space-4); }
  h4 { display: flex; align-items: center; gap: var(--h-space-2); margin: 0; padding: var(--h-space-2) var(--h-space-4); border-top: 1px solid var(--h-border); border-bottom: 1px solid var(--h-border); background: var(--h-bg); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); color: var(--h-text-faint); }
  .pane:first-child h4 { border-top: 0; }
  .count { font-variant-numeric: tabular-nums; }
  .dot.idle { background: transparent; border: 1.5px solid var(--h-success); }
  .dot.bad { background: var(--h-danger); }
  .state { font-size: var(--h-text-sm); color: var(--h-text-muted); white-space: nowrap; }
  .state.busy { display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid var(--h-success-border); border-radius: var(--h-radius-xs); background: var(--h-success-bg); color: var(--h-success); font-size: var(--h-text-xs); font-weight: var(--h-weight-medium); line-height: 1.4; }
  .state.off { color: var(--h-text-faint); }
  .sub .job { color: var(--h-text); }
  .box { container-type: inline-size; }
  @container (min-width: 860px) {
    .panes { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    .pane + .pane { border-left: 1px solid var(--h-border); }
    .pane h4 { border-top: 0; }
    .pane + .pane .row:last-child { border-bottom: 1px solid var(--h-border); }
  }
`

const RUNS = `title: Fleet runs
description: A repository's workflow runs per hour for the last 12 hours, failed ones stacked on top.
icon: ▥
keywords: github actions runs ci chart failures fleet
keys:
  repo:
    type: text
    required: true
    doc: The repository, like acme/app
  sample:
    type: enum
    values: [no, yes]
    default: no
    doc: Show made-up runs
data:
  source: fleet/runs?repo={{repo}}&sample={{sample}}
  every: 1m
  keys:
    started: { type: number }
    failed: { type: number }
    isSample: { type: boolean }
    hours:
      type: items
      keys:
        at: { type: text }
        started: { type: number }
        failed: { type: number }
        passPct: { type: number }
        failPct: { type: number }
example: |
  repo: acme/app
  sample: yes
template: |
  <section class="fleet" aria-label="Workflow runs for {{repo}}">
    {{#if @data}}
    <header class="sum">
      <h3 class="title">Runs in the last 12 hours</h3>
      <span><strong>{{started}}</strong> started</span>
      {{#if failed}}<span><span class="key fail" aria-hidden="true"></span><strong>{{failed}}</strong> failed</span>{{else}}<span class="zero"><strong>0</strong> failed</span>{{/if}}
      {{#if isSample}}<span class="tag">Sample data</span>{{/if}}
    </header>
    <ol class="bars">
      {{#each hours}}
      <li class="col" aria-label="{{at}}: {{started}} started, {{failed}} failed">
        <span class="stack" aria-hidden="true"><span class="seg fail" data-hb-percent="{{failPct}}"></span><span class="seg pass" data-hb-percent="{{passPct}}"></span></span>
        <small aria-hidden="true">{{at}}</small>
      </li>
      {{/each}}
    </ol>
    {{else}}
    <p class="wait">Reading the runs for {{repo}}.</p>
    {{/if}}
  </section>
style: |
${BASE}
  .key { display: inline-block; width: 8px; height: 8px; margin-right: 4px; border-radius: 2px; }
  .key.fail { background: var(--h-danger); }
  .bars { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); align-items: end; gap: var(--h-space-3); height: 168px; margin: 0; padding: var(--h-space-4) var(--h-space-4) var(--h-space-3); list-style: none; }
  .col { display: flex; flex-direction: column; align-items: center; gap: var(--h-space-2); height: 100%; min-width: 0; }
  .stack { display: flex; flex-direction: column; justify-content: flex-end; flex: 1; width: 100%; max-width: 28px; }
  .seg { display: block; width: 100%; height: var(--hb-percent); }
  .seg.pass { background: var(--h-border-control); }
  .seg.fail { background: var(--h-danger); }
  .stack .seg:not([data-hb-percent="0"]) { border-radius: var(--h-radius-xs) var(--h-radius-xs) 0 0; }
  .stack .seg.fail:not([data-hb-percent="0"]) ~ .seg.pass { border-radius: 0; }
  .col small { font-size: var(--h-text-xs); color: var(--h-text-faint); font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (max-width: 640px) {
    .bars { gap: var(--h-space-1); padding-left: var(--h-space-3); padding-right: var(--h-space-3); }
    .col:nth-child(even) small { visibility: hidden; }
  }
`
