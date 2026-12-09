import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { gitTimes } from './gitTimes.ts'

// A git hook (pre-push) sets GIT_DIR and friends: without this, the test repos would be the real one
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key]

const root = mkdtempSync(join(tmpdir(), 'hatch-git-times-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, args: string[], when?: string) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: {
      ...process.env,
      ...(when ? { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } : {}),
    },
    stdio: 'pipe',
  }).toString()
const put = (path: string, text: string) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

describe('gitTimes', () => {
  const repo = join(root, 'repo')
  const vault = join(repo, 'site vault')
  mkdirSync(vault, { recursive: true })
  git(repo, ['init', '-q'])
  put(join(vault, 'Docs/Start.md'), '# Start\n')
  put(join(vault, 'Docs/Guide é.md'), '# Guide\n')
  put(join(repo, 'README.md'), '# Repo\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-qm', 'one'], '2026-01-02T10:00:00Z')
  put(join(vault, 'Docs/Guide é.md'), '# Guide\n\nMore.\n')
  git(repo, ['commit', '-qam', 'two'], '2026-03-04T10:00:00Z')
  put(join(vault, 'Docs/New.md'), '# New\n')
  git(repo, ['add', '-A'])
  git(repo, ['commit', '-qm', 'three'], '2026-05-06T10:00:00Z')

  it('gives each file in the vault folder its last commit, by vault path', async () => {
    const times = await gitTimes(vault)
    expect(times?.get('Docs/Start.md')).toBe(Date.parse('2026-01-02T10:00:00Z'))
    expect(times?.get('Docs/Guide é.md')).toBe(Date.parse('2026-03-04T10:00:00Z'))
    expect(times?.get('Docs/New.md')).toBe(Date.parse('2026-05-06T10:00:00Z'))
    expect(times?.has('README.md')).toBe(false)
  })

  it('finds the vault through a symlinked path, as macOS gives /var for /private/var', async () => {
    const link = join(root, 'linked')
    symlinkSync(repo, link)
    const times = await gitTimes(join(link, vault.slice(repo.length + 1)))
    expect(times?.get('Docs/New.md')).toBe(Date.parse('2026-05-06T10:00:00Z'))
  })

  it('leaves out a file edited since its last commit, so its own time stands', async () => {
    put(join(vault, 'Docs/Start.md'), '# Start\n\nEdited.\n')
    expect((await gitTimes(vault))?.has('Docs/Start.md')).toBe(false)
    git(repo, ['checkout', '--', '.'])
  })

  it('leaves out files a shallow clone only shows in its cut-off commit', async () => {
    const shallow = join(root, 'shallow')
    git(root, ['clone', '-q', '--depth', '2', `file://${repo}`, shallow])
    const times = await gitTimes(join(shallow, 'site vault'))
    expect(times?.get('Docs/New.md')).toBe(Date.parse('2026-05-06T10:00:00Z'))
    expect(times?.get('Docs/Guide é.md')).toBeUndefined()
    expect(times?.get('Docs/Start.md')).toBeUndefined()
  })

  it('is null outside a repository', async () => {
    const plain = join(root, 'plain')
    mkdirSync(plain)
    expect(await gitTimes(plain)).toBeNull()
  })
})
