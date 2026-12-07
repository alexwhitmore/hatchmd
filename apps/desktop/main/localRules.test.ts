import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildArgs, checkKeyed, findProgram, readLocal } from './localRules.ts'

/** What a plugin may run and where its keys go (ctx.local). Plan: docs/plans/data-sources.md */

const err = (local: unknown) => {
  try {
    readLocal(local)
    return ''
  } catch (e) {
    return (e as Error).message
  }
}
const stats = { run: ['ssh', '-o', 'BatchMode=yes', '--', '{host}', 'uptime'], args: { host: 'host' } }

describe('local commands', () => {
  it("refuses shells and interpreters, placeholders that aren't whole arguments, and keys sent anywhere", () => {
    expect(err({ commands: { stats } })).toBe('')
    expect(err({ commands: { x: { run: ['sh', '-c', 'uptime'] } } })).toContain('runs sh')
    expect(err({ commands: { x: { run: ['/usr/bin/python3', 'x.py'] } } })).toContain('runs python3')
    expect(err({ commands: { x: { run: ['{host}'], args: { host: 'host' } } } })).toContain('program')
    expect(err({ commands: { x: { run: ['ssh', 'me@{host}'], args: { host: 'host' } } } })).toContain('whole argument')
    expect(err({ commands: { x: { run: ['ssh', '{host}'] } } })).toContain('no type')
    expect(err({ commands: { x: { run: ['./tool'] } } })).toContain('full path')
    expect(err({ secrets: { gh: { label: 'GitHub', hosts: ['*.github.com'] } } })).toContain('written out')
    for (const p of ['perl5.36', 'nodejs', 'busybox', '/usr/bin/awk', 'ruby3.3']) expect(err({ commands: { x: { run: [p, 'x'] } } })).toContain('runs whatever')
    expect(err({ commands: { x: { run: ['uptime'], description: 'fine\n\n\nhidden' } } })).toContain('one line')
    const long = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`c${i}`, { run: ['uptime', ...Array.from({ length: 23 }, () => 'x'.repeat(30))] }]))
    expect(err({ commands: long })).toContain('too long to show')
    expect(err({ commands: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`c${i}`, { run: ['uptime'] }])) })).toContain('8 commands')
  })

  it("fills only whole arguments with values that can't be an option or a second command", () => {
    const c = readLocal({ commands: { stats } }).commands.stats!
    expect(buildArgs(c, { host: 'me@ci-1.tail' })).toEqual(['-o', 'BatchMode=yes', '--', 'me@ci-1.tail', 'uptime'])
    for (const bad of ['-oProxyCommand=x', 'ci-1;reboot', 'ci 1', '$(id)', '']) expect(() => buildArgs(c, { host: bad })).toThrow()
  })

  it('sends a key only over https to its hosts, methods and paths, never climbing out of them', () => {
    const s = readLocal({ secrets: { gh: { label: 'GitHub', hosts: ['api.github.com'], methods: ['GET', 'POST'], paths: ['/repos/'] } } }).secrets.gh!
    expect(checkKeyed(s, 'https://api.github.com/repos/a/b/actions/runs', 'GET').pathname).toBe('/repos/a/b/actions/runs')
    expect(() => checkKeyed(s, 'https://evil.example/repos/x', 'GET')).toThrow('only sent to')
    expect(() => checkKeyed(s, 'https://api.github.com:8443/repos/x', 'GET')).toThrow('port')
    expect(() => checkKeyed(s, 'http://api.github.com/repos/x', 'GET')).toThrow('https')
    expect(() => checkKeyed(s, 'https://api.github.com/user', 'GET')).toThrow('paths under')
    expect(() => checkKeyed(s, 'https://api.github.com/repos/../user', 'GET')).toThrow('climbs')
    const site = readLocal({ secrets: { gh: { label: 'GitHub', hosts: ['api.github.com'], paths: ['/repos/acme/site'] } } }).secrets.gh!
    expect(checkKeyed(site, 'https://api.github.com/repos/acme/site/actions', 'GET').pathname).toBe('/repos/acme/site/actions')
    expect(() => checkKeyed(site, 'https://api.github.com/repos/acme/site-private/actions', 'GET')).toThrow('paths under')
    expect(() => checkKeyed(site, 'https://api.github.com/repos/acme/site/..%2f..%2fuser', 'GET')).toThrow('climbs')
    expect(() => checkKeyed(s, 'https://api.github.com/repos/a', 'DELETE')).toThrow('only sent with')
  })

  it.skipIf(process.platform === 'win32')('never runs a program that lives in the vault', async () => {
    const root = mkdtempSync(join(tmpdir(), 'hatch-vault-'))
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'tool'), '#!/bin/sh\n')
    chmodSync(join(root, 'bin', 'tool'), 0o755)
    await expect(findProgram(join(root, 'bin', 'tool'), tmpdir(), root)).rejects.toThrow("isn't installed")
    expect(await findProgram(join(root, 'bin', 'tool'), tmpdir(), join(root, 'other'))).toContain('tool')
  })
})

describe('the Fleet example', () => {
  it('passes the rules, so the desktop app accepts it', () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../../../examples/fleet/.hatch/plugins/fleet/manifest.json'), 'utf8')) as { local: unknown }
    expect(Object.keys(readLocal(manifest.local).commands)).toEqual(['tailnet', 'stats', 'macload', 'macmemory', 'macdisk'])
  })
})
