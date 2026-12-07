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

/** What `stats` prints: /proc/loadavg, nproc, free's Mem line, df's line for / */
function parseStats(out) {
  const [loadavg = '', cores = '', mem = '', disk = ''] = out.trim().split('\n')
  const load = Number(loadavg.split(' ')[0])
  const n = Number(cores) || 1
  const [, total, used] = mem.trim().split(/\s+/).map(Number)
  const pct = Number((disk.trim().split(/\s+/)[4] ?? '').replace('%', ''))
  const round = (x) => (Number.isFinite(x) ? Math.round(x) : undefined)
  return { cpu: round(Math.min(100, (load / n) * 100)), mem: total ? round((used / total) * 100) : undefined, disk: round(pct) }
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
      os: name === 'laptop' ? 'macOS' : 'linux',
      online,
      ip: `100.101.${10 + i}.${20 + i * 7}`,
      seen: online ? 'now' : '3h ago',
      ...(online && name !== 'laptop' ? { cpu: wave(i, i === 1 ? 82 : 35, 12), mem: wave(i + 2, 48, 10), disk: i === 4 ? 93 : wave(i + 4, 41, 4) } : {}),
    }
  })
}

function sampleRunners() {
  const t = Math.floor(Date.now() / 30_000)
  const runners = ['ci-runner-1', 'ci-runner-2', 'ci-runner-3', 'build-arm-1'].map((name, i) => ({
    name,
    status: name === 'build-arm-1' ? 'offline' : 'online',
    busy: name !== 'build-arm-1' && (t + i) % 3 !== 0,
    labels: name.startsWith('build-arm') ? 'self-hosted, linux, arm64' : 'self-hosted, linux, x64',
  }))
  const failed = [
    { id: 9001, name: 'test', branch: 'main', ago: '12m ago' },
    { id: 8994, name: 'e2e', branch: 'fix-login', ago: '1h ago' },
  ]
  return { runners, failed }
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

    /** Read machines over SSH, a few at a time, until the deadline. One that doesn't answer keeps its place, without numbers */
    async function withStats(hosts) {
      const todo = hosts.filter((h) => h.online && h.os === 'linux' && h.ssh).slice(0, SSH_MAX)
      const end = Date.now() + SSH_DEADLINE
      await Promise.all(
        todo.map(async (h) => {
          // Waiting its turn past the deadline: not started at all
          const r = await queued(() => (Date.now() > end ? Promise.resolve(null) : ctx.local.run('stats', { host: h.ssh }))).then(
            (x) => x,
            (e) => ({ code: -1, stderr: e.message }),
          )
          if (!r) h.problem = 'Not read in time'
          else if (r.code === 0) Object.assign(h, parseStats(r.stdout))
          else h.problem = r.code === 255 ? 'SSH didn\'t answer' : (r.stderr || 'SSH failed').trim().split('\n')[0].slice(0, 80)
        }),
      )
      return hosts
    }

    /** Fill in what the components show: counts, snoozes, and the warning a machine needs */
    function summarize(hosts, isSample) {
      for (const h of hosts) {
        h.snoozed = isSnoozed(h.name)
        h.warning = !h.online ? `Offline, seen ${h.seen}` : h.disk >= 90 ? 'Disk almost full' : h.cpu >= 90 ? 'Busy' : h.problem ?? ''
        h.quiet = h.snoozed && !!h.warning
        h.hasStats = typeof h.cpu === 'number'
        h.cpuLevel = h.cpu >= 90 ? 'hot' : 'ok'
        h.memLevel = h.mem >= 90 ? 'hot' : 'ok'
        h.diskLevel = h.disk >= 90 ? 'hot' : 'ok'
        delete h.ssh
      }
      const online = hosts.filter((h) => h.online).length
      return { hosts, online, offline: hosts.length - online, warnings: hosts.filter((h) => h.warning && !h.snoozed).length, isSample }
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
            name: p.HostName,
            os: p.OS === 'linux' ? 'linux' : p.OS === 'macOS' ? 'macOS' : String(p.OS ?? ''),
            online: p === status.Self || !!p.Online,
            ip: (p.TailscaleIPs ?? [])[0] ?? '',
            seen: p === status.Self || p.Online ? 'now' : ago(p.LastSeen),
            // Only names tailscale itself gave go to ssh: never a value from a note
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
          const [r, runs] = await Promise.all([gh(`/repos/${repo}/actions/runners?per_page=100`), gh(`/repos/${repo}/actions/runs?status=failure&per_page=5`)])
          const runners = (r.runners ?? []).map((x) => ({ name: x.name, status: x.status, busy: !!x.busy, labels: (x.labels ?? []).map((l) => l.name).join(', ') }))
          const failed = (runs.workflow_runs ?? []).map((x) => ({ id: x.id, name: x.name, branch: x.head_branch, ago: ago(x.updated_at) }))
          return { failed, ...counts(runners), isSample: false }
        },
      }),

      // Public: any chart in the vault can read it, since it only reads
      ctx.data.addSource({
        name: 'runs',
        title: 'Workflow runs per hour',
        description: "A repository's workflow runs started and failed in each of the last 12 hours (its latest 100 runs). repo=owner/name. sample=yes answers made-up ones",
        public: true,
        async read(params) {
          if (sample(params)) return { hours: sampleRuns() }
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
          return { hours: hours.map(({ t, ...h }) => h) }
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
    )
  },
}

function counts(list) {
  const runners = list.map((r) => ({ ...r, online: r.status === 'online', state: r.status === 'online' ? 'Idle' : 'Offline' }))
  const online = runners.filter((r) => r.status === 'online')
  const busy = online.filter((r) => r.busy).length
  return { runners, online: online.length, busy, idle: online.length - busy, offline: runners.length - online.length }
}

// -- The components the dashboard is made of ------------------------------------------------
// Plain component files (docs/components.md), checked like any other. Only these, the
// plugin's own, may read its hosts and runners sources.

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
      <span><strong>{{online}}</strong> online</span>
      <span><strong>{{offline}}</strong> offline</span>
      {{#if warnings}}<span class="warn"><strong>{{warnings}}</strong> need a look</span>{{else}}<span><strong>0</strong> need a look</span>{{/if}}
      {{#if isSample}}<span class="tag">Sample data</span>{{/if}}
    </header>
    <ul class="rows">
      {{#each hosts}}
      <li class="row">
        <div class="who">
          {{#if online}}<span class="dot on" aria-hidden="true"></span>{{else}}<span class="dot" aria-hidden="true"></span>{{/if}}
          <div>
            <strong>{{name}}</strong>
            {{#if warning}}{{#if snoozed}}<small class="quiet">{{warning}} (snoozed)</small>{{else}}<small class="warn">{{warning}}</small>{{/if}}{{else}}<small>{{os}} · {{ip}}</small>{{/if}}
          </div>
        </div>
        <div class="meters">
          {{#if hasStats}}
          <span class="meter"><small>CPU {{cpu}}%</small><span class="track"><span class="fill {{cpuLevel}}" data-hb-percent="{{cpu}}" aria-label="CPU"></span></span></span>
          <span class="meter"><small>Memory {{mem}}%</small><span class="track"><span class="fill {{memLevel}}" data-hb-percent="{{mem}}" aria-label="Memory"></span></span></span>
          <span class="meter"><small>Disk {{disk}}%</small><span class="track"><span class="fill {{diskLevel}}" data-hb-percent="{{disk}}" aria-label="Disk"></span></span></span>
          {{else}}
          <small class="none">No load figures</small>
          {{/if}}
        </div>
        <div class="act">
          {{#if warning}}
            {{#if snoozed}}
            <button class="btn" data-hb-action="fleet/unsnooze?host={{name}}" aria-label="Show the warning for {{name}} again">Unsnooze</button>
            {{else}}
            <button class="btn" data-hb-action="fleet/snooze?host={{name}}" aria-label="Snooze the warning for {{name}}">Snooze 1h</button>
            {{/if}}
          {{/if}}
        </div>
      </li>
      {{/each}}
    </ul>
    {{else}}
    <p class="wait">Machines show once Fleet has read them.</p>
    {{/if}}
  </section>
style: |
  .fleet { border: 1px solid var(--h-border); border-radius: var(--h-radius-lg); overflow: hidden; }
  .sum { display: flex; flex-wrap: wrap; align-items: center; gap: var(--h-space-4); padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); background: var(--h-bg-subtle); font-size: var(--h-text-sm); color: var(--h-text-muted); }
  .sum strong { color: var(--h-text); font-variant-numeric: tabular-nums; }
  .tag { margin-left: auto; padding: 2px 8px; border-radius: var(--h-radius-sm); background: var(--h-info-bg); color: var(--h-info); font-size: var(--h-text-xs); }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 2fr) 6.5em; align-items: center; gap: var(--h-space-4); padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); }
  .row:last-child { border-bottom: 0; }
  .who { display: flex; align-items: flex-start; gap: var(--h-space-3); min-width: 0; }
  .who div { display: flex; flex-direction: column; min-width: 0; }
  .who strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--h-text-ui); font-weight: var(--h-weight-medium); }
  .who small, .meter small, .none, .wait { color: var(--h-text-muted); font-size: var(--h-text-xs); }
  .none { grid-column: 1 / -1; color: var(--h-text-faint); }
  .dot { flex: none; width: 8px; height: 8px; margin-top: 7px; border-radius: 50%; background: var(--h-text-faint); }
  .dot.on { background: var(--h-success); }
  .meters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--h-space-3); }
  .meter { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-variant-numeric: tabular-nums; }
  .track { height: 4px; border-radius: 2px; background: var(--h-surface-active); overflow: hidden; }
  .fill { display: block; height: 100%; width: var(--hb-percent); background: var(--h-text-muted); }
  .fill.hot { background: var(--h-warning); }
  .act { grid-column: 3; grid-row: 1; display: flex; align-items: center; justify-content: flex-end; gap: var(--h-space-2); min-width: 0; min-height: 28px; }
  .warn, .sum .warn strong { color: var(--h-warning); }
  .who .warn { color: var(--h-warning); font-weight: var(--h-weight-medium); }
  .who .quiet { color: var(--h-text-faint); }
  .btn { height: 28px; padding: 0 10px; border: 1px solid var(--h-border); border-radius: var(--h-radius); background: var(--h-bg); color: var(--h-text); font-size: var(--h-text-sm); white-space: nowrap; }
  .btn { position: relative; }
  .btn::after { content: ""; position: absolute; inset: -8px; }
  .btn:hover { background: var(--h-surface-hover); }
  .btn:focus-visible { outline: none; box-shadow: var(--h-focus-ring); }
  .wait { margin: 0; padding: var(--h-space-4); }
  @media (max-width: 640px) { .row { grid-template-columns: minmax(0, 1fr) 6.5em; row-gap: var(--h-space-2); } .meters { grid-column: 1 / -1; grid-row: 2; padding-left: calc(8px + var(--h-space-3)); } .act { grid-column: 2; } .meters:has(.none) { display: none; } }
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
    offline: { type: number }
    isSample: { type: boolean }
    runners:
      type: items
      keys:
        name: { type: text }
        state: { type: text }
        online: { type: boolean }
        busy: { type: boolean }
        labels: { type: text }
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
      <span><strong>{{busy}}</strong> busy</span>
      <span><strong>{{idle}}</strong> idle</span>
      <span><strong>{{offline}}</strong> offline</span>
      {{#if isSample}}<span class="tag">Sample data</span>{{/if}}
    </header>
    <ul class="rows">
      {{#each runners}}
      <li class="row">
        <span class="name">{{#if online}}<span class="dot on" aria-hidden="true"></span>{{else}}<span class="dot" aria-hidden="true"></span>{{/if}}<strong>{{name}}</strong></span>
        <small>{{labels}}</small>
        {{#if busy}}<span class="state busy">Running a job</span>{{else}}{{#if online}}<span class="state">{{state}}</span>{{else}}<span class="state off">{{state}}</span>{{/if}}{{/if}}
      </li>
      {{/each}}
    </ul>
    {{#if failed}}
    <h3>Failed lately</h3>
    <ul class="rows">
      {{#each failed}}
      <li class="row">
        <span class="name"><span class="dot bad" aria-hidden="true"></span><strong>{{name}}</strong></span>
        <small>Failed on {{branch}} · {{ago}}</small>
        <button class="btn" data-hb-action="fleet/rerun?repo={{repo}}&run={{id}}&sample={{sample}}">Re-run</button>
      </li>
      {{/each}}
    </ul>
    {{/if}}
    {{else}}
    <p class="wait">Runners show once Fleet has read them.</p>
    {{/if}}
  </section>
style: |
  .fleet { border: 1px solid var(--h-border); border-radius: var(--h-radius-lg); overflow: hidden; }
  .sum { display: flex; flex-wrap: wrap; align-items: center; gap: var(--h-space-4); padding: var(--h-space-3) var(--h-space-4); border-bottom: 1px solid var(--h-border); background: var(--h-bg-subtle); font-size: var(--h-text-sm); color: var(--h-text-muted); }
  .sum strong { color: var(--h-text); font-variant-numeric: tabular-nums; }
  .tag { margin-left: auto; padding: 2px 8px; border-radius: var(--h-radius-sm); background: var(--h-info-bg); color: var(--h-info); font-size: var(--h-text-xs); }
  h3 { margin: 0; padding: var(--h-space-2) var(--h-space-4); border-top: 1px solid var(--h-border); border-bottom: 1px solid var(--h-border); background: var(--h-bg-subtle); font-size: var(--h-text-sm); font-weight: var(--h-weight-medium); color: var(--h-text-muted); }
  .rows { list-style: none; margin: 0; padding: 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 7.5em; align-items: center; gap: var(--h-space-4); min-height: 44px; padding: var(--h-space-2) var(--h-space-4); border-bottom: 1px solid var(--h-border); font-size: var(--h-text-ui); }
  .row:last-child { border-bottom: 0; }
  .name { display: flex; align-items: center; gap: var(--h-space-3); min-width: 0; }
  .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--h-text-faint); }
  .dot.on { background: var(--h-success); }
  .dot.bad { background: var(--h-danger); }
  .row strong { font-weight: var(--h-weight-medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row small, .wait { color: var(--h-text-muted); font-size: var(--h-text-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state { justify-self: end; font-size: var(--h-text-sm); color: var(--h-text-muted); white-space: nowrap; }
  .row .btn { justify-self: end; }
  .state.busy { color: var(--h-success); }
  .state.off { color: var(--h-text-faint); }
  @media (max-width: 640px) { .row { grid-template-columns: minmax(0, 1fr) auto; row-gap: 2px; } .row small { grid-column: 1; grid-row: 2; padding-left: calc(8px + var(--h-space-3)); } .state, .row .btn { grid-column: 2; grid-row: 1 / span 2; } }
  .btn { height: 28px; padding: 0 10px; border: 1px solid var(--h-border); border-radius: var(--h-radius); background: var(--h-bg); color: var(--h-text); font-size: var(--h-text-sm); white-space: nowrap; }
  .btn { position: relative; }
  .btn::after { content: ""; position: absolute; inset: -8px; }
  .btn:hover { background: var(--h-surface-hover); }
  .btn:focus-visible { outline: none; box-shadow: var(--h-focus-ring); }
  .wait { margin: 0; padding: var(--h-space-4); }
`
