import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryFileSystem } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { checkConfig, createRunner, keyReader, stateStore, STATUS_FILE, type Get, type RunnerConfig, type RunnerState } from './index.ts'

const ROUTINE = `name: Stars
on:
  schedule: every day at 07:30
timezone: UTC
steps:
  - fetch: https://api.github.com/user/starred
    key: github
    as: stars
  - pick: stars
    new: id
    as: items
  - write:
      note: Stars
      each: items
      line: "- {{name}}"
`

const STARRED = { status: 200, text: JSON.stringify([{ id: 1, name: 'hatch' }]) }

function harness(files: Record<string, string> = { '.hatch/routines/stars.yaml': ROUTINE }, keys: Record<string, string | null> = { github: 'k-123' }) {
  const fs = new MemoryFileSystem(files)
  let s: RunnerState = { approved: {}, lastRun: {}, seen: {} }
  const state = { read: () => structuredClone(s), write: (n: RunnerState) => void (s = structuredClone(n)) }
  let now = new Date('2026-12-07T07:31:00Z')
  const asked: { url: string; headers: Record<string, string>; keyed: boolean }[] = []
  const get: Get = (url, o) => {
    asked.push({ url, ...o })
    return Promise.resolve(STARRED)
  }
  const config: RunnerConfig = { vault: '/v', data: '/d', keys: { github: { env: 'X', hosts: ['api.github.com'] } } }
  const runner = createRunner({ config, fs, state, now: () => now, get, readKey: (n) => keys[n] ?? null })
  return {
    fs,
    runner,
    asked,
    state: () => s,
    at: (d: string) => (now = new Date(d)),
    status: async () => (JSON.parse(await fs.readText(STATUS_FILE)) as { routines: Record<string, { state: string; problem?: string }> }).routines,
  }
}

describe('runner', () => {
  it('runs nothing until the owner approves, and an edit needs approving again', async () => {
    const h = harness()
    expect(await h.runner.tick()).toEqual([])
    expect((await h.status()).stars?.state).toBe('waiting for approval')
    expect(await h.runner.approve(['stars'])).toEqual(['stars'])
    expect(await h.runner.tick()).toEqual(['stars'])
    expect(await h.fs.readText('Stars.md')).toContain('- hatch')
    expect(h.asked[0]?.headers.authorization).toBe('Bearer k-123')
    expect(h.asked[0]?.keyed).toBe(true)

    await h.fs.writeText('.hatch/routines/stars.yaml', ROUTINE.replace('Stars', 'Starred'))
    h.at('2026-12-08T07:31:00Z')
    expect(await h.runner.tick()).toEqual([])
    expect((await h.status()).stars?.state).toBe('waiting for approval')
  })

  it('says approved before the first run, then ok from that run on', async () => {
    const h = harness()
    h.at('2026-12-07T06:00:00Z')
    await h.runner.approve('all')
    await h.runner.tick()
    expect((await h.status()).stars).toEqual({ state: 'approved', name: 'Stars' })
    h.at('2026-12-07T07:31:00Z')
    expect(await h.runner.tick()).toEqual(['stars'])
    expect((await h.status()).stars).toEqual({ state: 'ok', name: 'Stars', since: '2026-12-07T07:31:00.000Z' })
  })

  it('writes no status file in a vault without routines, and takes ids like "constructor" as plain names', async () => {
    const h = harness({})
    await h.runner.tick()
    expect(await h.fs.readText(STATUS_FILE).catch(() => null)).toBeNull()
    const c = harness({ '.hatch/routines/constructor.yaml': ROUTINE })
    expect((await c.runner.list())[0]?.approved).toBe(false)
    await c.runner.tick()
    expect(Object.getOwnPropertyDescriptor(await c.status(), 'constructor')?.value).toMatchObject({ state: 'waiting for approval' })
  })

  it('runs each routine once per turn and writes status only when it changes', async () => {
    const h = harness()
    await h.runner.approve('all')
    await h.runner.tick()
    const first = await h.fs.readText(STATUS_FILE)
    h.at('2026-12-07T07:45:00Z')
    expect(await h.runner.tick()).toEqual([])
    h.at('2026-12-08T07:31:00Z')
    expect(await h.runner.tick()).toEqual(['stars'])
    expect(await h.fs.readText(STATUS_FILE)).toBe(first)
  })

  it('sends a key only to its hosts, and says when a key is missing', async () => {
    const h = harness({ '.hatch/routines/stars.yaml': ROUTINE.replace('api.github.com', 'evil.example.com') })
    await h.runner.approve('all')
    await h.runner.tick()
    expect(h.asked).toEqual([])
    expect((await h.status()).stars).toMatchObject({ state: 'failed', problem: expect.stringContaining('may only go to api.github.com') })

    const g = harness(undefined, { github: null })
    await g.runner.approve('all')
    await g.runner.tick()
    expect((await g.status()).stars).toMatchObject({ state: 'failed', problem: expect.stringContaining('has no value') })
  })

  it('reports files with problems and never approves them', async () => {
    const h = harness({ '.hatch/routines/bad.yaml': 'name: Bad\nsteps: []\n' })
    expect(await h.runner.approve('all')).toEqual([])
    await h.runner.tick()
    expect((await h.status()).bad?.state).toBe('has problems')
  })

  it('drops approvals for files that are gone', async () => {
    const h = harness()
    await h.runner.approve('all')
    await h.fs.remove('.hatch/routines/stars.yaml')
    await h.runner.approve('all')
    expect(h.state().approved).toEqual({})
  })
})

describe('config and keys', () => {
  it('checks runner.json in plain words', () => {
    expect(() => checkConfig({ vault: '/v', keys: { github: { env: 'X', hosts: ['*.github.com'] } }, extra: 1 }, '/base')).toThrow(/"extra" isn't a runner setting[\s\S]*needs "hosts"/)
    expect(() => checkConfig({ vault: '/v', keys: { github: { env: '', headers: 'X-Key', hosts: ['api.github.com', 3] } } }, '/base')).toThrow(
      /"headers", which isn't a key setting[\s\S]*exactly one of env[\s\S]*needs "hosts"/,
    )
    expect(() => checkConfig({ vault: '.', keys: { gh: { file: 'gh.key', hosts: ['api.github.com'] } } }, '/srv/vault')).toThrow(/inside the vault[\s\S]*data folder .* is inside the vault/)
    expect(() => checkConfig({ vault: '/v', data: '' }, '/base')).toThrow(/"data" is a folder path/)
    expect(checkConfig({ vault: 'vault', keys: { gh: { file: 'secrets/gh', hosts: ['API.github.com'] } } }, '/base')).toEqual({
      vault: '/base/vault',
      data: '/base/.hatch-runner',
      keys: { gh: { file: '/base/secrets/gh', hosts: ['api.github.com'] } },
    })
  })

  it('reads keys from the environment or a file, fresh each time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-'))
    writeFileSync(join(dir, 'gh'), 'from-file\n')
    const config = checkConfig({ vault: '/v', keys: { a: { env: 'A_KEY', hosts: ['a.example'] }, b: { file: 'gh', hosts: ['b.example'] } } }, dir)
    const read = keyReader(config, { A_KEY: 'from-env' })
    expect([read('a'), read('b'), read('c')]).toEqual(['from-env', 'from-file', null])
  })

  it('keeps state outside the vault, readable only by the runner', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'runner-')), 'data')
    const store = stateStore(dir)
    expect(store.read()).toEqual({ approved: {}, lastRun: {}, seen: {} })
    store.write({ approved: { a: 'h' }, lastRun: {}, seen: {} })
    expect(store.read().approved).toEqual({ a: 'h' })
    expect((statSync(join(dir, 'state.json')).mode & 0o777).toString(8)).toBe('600')
    writeFileSync(join(dir, 'state.json'), '{ broken')
    expect(() => store.read()).toThrow(/isn't valid JSON/)
  })
})

describe('hatch-runner on a real folder', () => {
  const cli = join(import.meta.dirname, 'cli.ts')
  const tsx = join(import.meta.dirname, '../../../node_modules/.bin/tsx')
  const run = (dir: string, ...args: string[]) => execFileSync(tsx, [cli, '--config', join(dir, 'runner.json'), ...args], { encoding: 'utf8' })

  it('lists, approves and runs a routine, writing notes and status in the vault and state beside runner.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runner-e2e-'))
    mkdirSync(join(dir, 'vault/.hatch/routines'), { recursive: true })
    mkdirSync(join(dir, 'vault/Projects'))
    writeFileSync(join(dir, 'vault/Projects/Alpha.md'), '---\nstatus: active\n---\n# Alpha\n')
    writeFileSync(
      join(dir, 'vault/.hatch/routines/active.yaml'),
      'name: Active projects\non:\n  schedule: every 15 minutes\nsteps:\n  - query:\n      folder: Projects\n      where:\n        - { property: status, value: active }\n    as: projects\n  - write:\n      note: Active\n      each: projects\n      line: "- {{link}}"\n',
    )
    writeFileSync(join(dir, 'runner.json'), '{ "vault": "vault" }')
    expect(run(dir, 'list')).toBe('active  waiting for approval  (Active projects)\n')
    run(dir, 'once')
    expect(() => readFileSync(join(dir, 'vault/Active.md'))).toThrow()
    expect(run(dir, 'approve', 'active')).toBe('Approved active.\n')
    run(dir, 'once')
    expect(readFileSync(join(dir, 'vault/Active.md'), 'utf8')).toBe('# Active\n\n- [[Projects/Alpha|Alpha]]\n')
    expect(JSON.parse(readFileSync(join(dir, 'vault/.hatch/routines/status.json'), 'utf8')).routines.active.state).toBe('ok')
    expect(Object.keys(JSON.parse(readFileSync(join(dir, '.hatch-runner/state.json'), 'utf8')).approved)).toEqual(['active'])
  }, 30_000)

  it('builds into one file that runs with plain node', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'runner-build-')), 'hatch-runner.mjs')
    const esbuild = join(import.meta.dirname, '../../../node_modules/.bin/esbuild')
    execFileSync(esbuild, [
      cli,
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--target=node22',
      "--banner:js=import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
      `--outfile=${out}`,
      '--log-level=warning',
    ])
    const dir = mkdtempSync(join(tmpdir(), 'runner-bundle-'))
    mkdirSync(join(dir, 'vault/.hatch/routines'), { recursive: true })
    writeFileSync(
      join(dir, 'vault/.hatch/routines/feed.yaml'),
      'name: Feed\non:\n  schedule: every hour\nsteps:\n  - fetch: https://a.example/feed.xml\n    as: feed\n  - pick: feed.items\n    new: id\n    as: posts\n  - write:\n      note: Reading\n      each: posts\n      line: "- {{title}}"\n',
    )
    writeFileSync(join(dir, 'runner.json'), '{ "vault": "vault" }')
    expect(execFileSync('node', [out, '--config', join(dir, 'runner.json'), 'list'], { encoding: 'utf8' })).toBe('feed  waiting for approval  (Feed)\n')
  }, 30_000)
})
