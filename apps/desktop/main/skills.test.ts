import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { registerSkills } from './skillsIpc.ts'

type Result = { changed: number; skipped: string[]; failed: string[]; later: number }

function setup(onConfirm: () => void = () => {}) {
  const home = mkdtempSync(join(tmpdir(), 'hatch-skills-'))
  const account = join(home, '.claude')
  mkdirSync(account)
  const handlers = new Map<string, (...a: unknown[]) => Promise<unknown>>()
  const dialogs: string[] = []
  registerSkills({
    handle: ((name: string, fn: (...a: unknown[]) => Promise<unknown>) => handlers.set(name, fn)) as never,
    from: () => {},
    home,
    claudeHere: async () => [account],
    confirm: async (_m, detail) => {
      dialogs.push(detail)
      onConfirm()
      return true
    },
  })
  const apply = (skills: { name: string; description: string; body: string }[], keep: string[] = [], source = 'v1') => handlers.get('sessions:skills:apply')!({ skills, keep, source }) as Promise<Result>
  return { home, skills: join(account, 'skills'), apply, dialogs }
}

const ship = { name: 'ship', description: 'When cutting a release', body: '# Ship\n\n1. Tag it' }

describe('skills copy', () => {
  it('writes a marked skill, shows it first, and leaves the person’s own alone', async () => {
    const w = setup()
    mkdirSync(join(w.skills, 'mine'), { recursive: true })
    writeFileSync(join(w.skills, 'mine', 'SKILL.md'), 'my own')
    const r = await w.apply([ship, { ...ship, name: 'mine' }])
    expect(r).toMatchObject({ changed: 1, failed: [] })
    expect(r.skipped).toEqual(['mine in ~/.claude/skills: your own, not from Hatch'])
    expect(readFileSync(join(w.skills, 'ship', 'SKILL.md'), 'utf8')).toBe('---\nname: "ship"\ndescription: "When cutting a release"\n---\n\n# Ship\n\n1. Tag it\n')
    expect(readFileSync(join(w.skills, 'mine', 'SKILL.md'), 'utf8')).toBe('my own')
    expect(w.dialogs[0]).toContain('• ship (new): When cutting a release\n    # Ship\n    \n    1. Tag it')
    // Nothing to do the second time
    expect((await w.apply([ship, { ...ship, name: 'mine' }])).changed).toBe(0)
  })

  it('takes out its copy when the note is gone, only for this vault', async () => {
    const w = setup()
    await w.apply([ship])
    expect((await w.apply([], [], 'v2')).changed).toBe(0)
    expect(existsSync(join(w.skills, 'ship'))).toBe(true)
    expect((await w.apply([], ['ship'])).changed).toBe(0)
    expect((await w.apply([])).changed).toBe(1)
    expect(existsSync(join(w.skills, 'ship'))).toBe(false)
  })

  it('leaves a skill edited while the dialog was up, and never writes through links', async () => {
    let dir = ''
    const w = setup(() => writeFileSync(join(dir, 'ship', 'SKILL.md'), 'edited meanwhile'))
    dir = w.skills
    mkdirSync(join(w.skills, 'ship'), { recursive: true })
    writeFileSync(join(w.skills, 'ship', 'SKILL.md'), 'old')
    writeFileSync(join(w.skills, 'ship', '.hatch-skill'), `${(await import('@hatch/sessions')).skillHash('old')}\nv1\n`)
    const r = await w.apply([ship])
    expect(r.failed).toEqual(['ship in ~/.claude/skills: changed while you were deciding'])
    expect(readFileSync(join(w.skills, 'ship', 'SKILL.md'), 'utf8')).toBe('edited meanwhile')

    const v = setup()
    const elsewhere = mkdtempSync(join(tmpdir(), 'hatch-skills-elsewhere-'))
    mkdirSync(v.skills, { recursive: true })
    symlinkSync(elsewhere, join(v.skills, 'ship'))
    expect((await v.apply([ship])).skipped).toEqual(['ship in ~/.claude/skills: a link, which Hatch doesn’t write through'])
    expect(existsSync(join(elsewhere, 'SKILL.md'))).toBe(false)
  })

  it('refuses names and fields the window shouldn’t send', async () => {
    const w = setup()
    await expect(w.apply([{ ...ship, name: '../x' }])).rejects.toThrow('can’t be used')
    await expect(w.apply([{ ...ship, description: 'a\nb' }])).rejects.toThrow('can’t be used')
  })
})
