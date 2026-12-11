/**
 * Which of Hatch's own builds are behind main: "my docs still haven't updated"
 * means a merge that changed a deployed thing never went out.
 *
 *   npx tsx scripts/deployed.ts            # every target in scripts/deploys.json
 *   npx tsx scripts/deployed.ts --json
 *
 * For each target it finds the commit that runs (a build.json the build
 * writes, or a checkout's HEAD), then lists the commits on origin/main since
 * then that touch the target's sources. Behind, or no way to tell, fails with
 * the command that brings it up to date. Run it after merging, and before
 * saying a change is live.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

interface Target {
  name: string
  url?: string
  git?: string
  sources: string[]
  redeploy: string
}

const root = resolve(import.meta.dirname, '..')
const { targets } = JSON.parse(readFileSync(join(root, 'scripts/deploys.json'), 'utf8')) as { targets: Target[] }
const git = (args: string[], cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

try {
  git(['fetch', '--quiet', 'origin', 'main'])
} catch {
  // An old origin/main would call a stale build up to date
  console.log('FAIL could not fetch origin/main, so behind can not be told')
  process.exit(1)
}
const main = git(['rev-parse', 'origin/main'])

async function running(t: Target): Promise<string> {
  if (t.git) {
    const dir = t.git.replace(/^~(?=\/)/, homedir())
    if (!existsSync(dir)) throw new Error(`no checkout at ${dir} on this computer`)
    return git(['rev-parse', 'HEAD'], dir)
  }
  const res = await fetch(t.url!, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`${t.url} answered ${res.status}: build it again so it has a build.json`)
  const { commit, dirty } = (await res.json()) as { commit?: unknown; dirty?: unknown }
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${t.url} has no commit`)
  if (dirty) throw new Error(`built from ${commit.slice(0, 8)} with uncommitted changes`)
  return commit
}

const results = []
for (const t of targets) {
  try {
    const at = await running(t)
    let behind: string[] = []
    try {
      // Built from a branch, or history moved: main never had what runs
      git(['merge-base', '--is-ancestor', at, main])
      behind = git(['log', '--format=%h %s', `${at}..${main}`, '--', ...t.sources])
        .split('\n')
        .filter(Boolean)
    } catch {
      results.push({ name: t.name, error: `${at.slice(0, 8)} isn't on main`, redeploy: t.redeploy })
      continue
    }
    results.push({ name: t.name, at, behind, redeploy: t.redeploy })
  } catch (e) {
    results.push({ name: t.name, error: (e as Error).message.split('\n')[0], redeploy: t.redeploy })
  }
}

if (process.argv.includes('--json')) console.log(JSON.stringify({ main, results }, null, 2))
else
  for (const r of results) {
    if ('error' in r) console.log(`FAIL ${r.name}: can't tell what runs (${r.error})\n  fix: ${r.redeploy}`)
    else if (r.behind.length)
      console.log(
        `FAIL ${r.name}: ${r.behind.length} commits behind main that change it\n${r.behind
          .slice(0, 8)
          .map((c) => `  - ${c}`)
          .join('\n')}\n  fix: ${r.redeploy}`,
      )
    else console.log(`ok   ${r.name}: up to date (${r.at.slice(0, 8)})`)
  }
const failed = results.filter((r) => 'error' in r || r.behind.length).length
if (!process.argv.includes('--json')) console.log(failed ? `${failed} of ${results.length} behind or unknown: failed` : 'all passed')
process.exit(failed ? 1 : 0)
