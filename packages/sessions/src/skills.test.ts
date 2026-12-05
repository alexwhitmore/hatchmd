import { describe, expect, it } from 'vitest'
import { planSkills, readSkill, type SkillOnDisk, skillFile, skillHash, skillMark, skillName, type SkillSource } from './skills.ts'

const src = (name: string, body = `Do the ${name} steps.`): SkillSource => ({ name, description: `Use for ${name}`, body })
const ours = (s: SkillSource, source = 'v1'): SkillOnDisk => ({ text: skillFile(s), mark: skillMark(skillFile(s), source) })

describe('skills', () => {
  it('names a skill from its note', () => {
    expect(skillName('Agent skills/Release checklist.md')).toBe('release-checklist')
    expect(skillName('Agent skills/Café — notes_v2.md')).toBe('cafe-notes-v2')
  })

  it('reads the description from front matter, or the first plain line', () => {
    expect(readSkill('Agent skills/Ship.md', '---\ndescription: "When shipping a \\"release\\""\ntags: [x]\n---\n# Ship\n\n1. Tag it')).toEqual({
      name: 'ship',
      description: 'When shipping a "release"',
      body: '# Ship\n\n1. Tag it',
    })
    expect(readSkill('Agent skills/Ship.md', '---\ndescription: >\n  When shipping\n  a release\nother: 1\n---\nBody')).toMatchObject({ description: 'When shipping a release' })
    // An empty value doesn't take the next line
    expect(readSkill('Agent skills/Ship.md', '---\ndescription:\nother: x\n---\nUse when shipping.')).toMatchObject({ description: 'Use when shipping.' })
    expect(readSkill('Agent skills/Ship.md', '# Ship\n\nUse when shipping.\n\n- step')).toMatchObject({ description: 'Use when shipping.' })
    expect(readSkill('Agent skills/Ship.md', '# Ship\n- only a list')).toEqual({ error: 'it needs a one-line description saying when to use it' })
    expect(readSkill('Agent skills/!!!.md', 'Use it.')).toEqual({ error: 'its name needs letters or numbers' })
  })

  it('quotes the name and description, so neither can add keys or turn into a number', () => {
    expect(skillFile({ name: 'no', description: 'Use: when "x"', body: 'Body' })).toBe('---\nname: "no"\ndescription: "Use: when \\"x\\""\n---\n\nBody\n')
  })

  it('adds, updates and removes only its own copies from this vault', () => {
    const a = src('a')
    const disk = new Map<string, SkillOnDisk>([
      ['a', ours(a)],
      ['b', ours(src('b', 'older text'))],
      ['c', ours(src('c', 'old text'))],
      ['other-vault', ours(src('other-vault'), 'v2')],
      ['unreadable', ours(src('unreadable'))],
      ['with-files', { ...ours(src('with-files')), extra: true }],
      ['mine', { text: 'my own', mark: null }],
      ['edited', { text: 'changed by hand', mark: skillMark('what Hatch wrote', 'v1') }],
      ['linked', { text: null, mark: null, link: true }],
      ['cased', { text: null, mark: null, odd: true }],
    ])
    const plan = planSkills([a, src('b'), src('new'), src('mine'), { ...src('edited'), body: 'new' }, src('linked'), src('cased')], disk, 'v1', ['unreadable'])
    expect(plan).toEqual([
      { name: 'b', do: 'update' },
      { name: 'new', do: 'add' },
      { name: 'mine', do: 'skip', why: 'yours' },
      { name: 'edited', do: 'skip', why: 'edited' },
      { name: 'linked', do: 'skip', why: 'link' },
      { name: 'cased', do: 'skip', why: 'yours' },
      { name: 'c', do: 'remove' },
    ])
    // An edited copy whose note is gone stays
    expect(planSkills([], new Map([['edited', { text: 'changed', mark: skillMark('orig', 'v1') }]]), 'v1')).toEqual([])
    // Mark written but SKILL.md not yet (a stop between the two): still Hatch's, so it's finished next time
    expect(planSkills([src('half')], new Map([['half', { text: null, mark: `${skillHash('x')}\nv1\n` }]]), 'v1')).toEqual([{ name: 'half', do: 'update' }])
  })
})
