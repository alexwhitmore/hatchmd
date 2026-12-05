import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '@hatch/markdown'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { candidateNote, DEFAULT_SCORECARD, fileName } from './careers.ts'

describe('candidate notes', () => {
  it('turn an application into a note, with what people typed kept as plain text', () => {
    const md = candidateNote(
      {
        id: 'a',
        jobId: 'jobs/designer',
        jobTitle: 'Designer',
        name: 'Sam "Sammy" Lee',
        email: 'sam@example.com',
        phone: '',
        links: 'https://sam.example javascript:alert(1) https://github.com/sam',
        answers: [{ question: 'Why us?', answer: '<img src=x onerror=alert(1)> see [[Secret note]] ![[x.png]]' }],
        resume: { name: 'Sam resume.pdf', type: 'application/pdf', size: 10 },
        createdAt: Date.UTC(2026, 10, 28),
      },
      'Candidates/Designer/Sam.assets/Sam resume.pdf',
      'Designer',
    )
    const fm = parseFrontmatter(md.split('\n---\n')[0]!.replace(/^---\n/, ''))
    expect(fm.stage).toBe('Applied')
    expect(fm.email).toBe('sam@example.com')
    expect(fm.applied).toBe('2026-11-28')
    expect(md).toContain('# Sam "Sammy" Lee')
    expect(fm.publish).toBe(false)
    expect(fm.application).toBe('a')
    expect(md).not.toContain('[[Secret note]]')
    expect(md).not.toContain('![[x.png]]')
    expect(md).not.toContain('javascript:')
    expect(md).toContain('- <https://github.com/sam>')
    expect(md).toContain('[[Candidates/Designer/Sam.assets/Sam resume.pdf|Resume]]')
  })

  it('adds the team’s scorecard before Notes, or none when it’s empty', () => {
    const app = { id: 'b', jobId: 'j', jobTitle: 'Designer', name: 'Ana', email: 'ana@example.com', phone: '', links: '', answers: [], resume: null, createdAt: Date.UTC(2026, 10, 28) }
    const md = candidateNote(app, null, null, DEFAULT_SCORECARD)
    expect(md).toMatch(/## Scorecard\n\n- Skills:\n- Experience:\n- Communication:\n- Overall:\n\n## Notes\n/)
    expect(candidateNote(app, null, null, '- Craft: \n- Taste:\n')).toContain('## Scorecard\n\n- Craft: \n- Taste:\n\n## Notes')
    expect(candidateNote(app, null, null, '  \n')).not.toContain('## Scorecard')
  })

  it('keeps what applicants typed from turning into tags, tasks, headings or links', async () => {
    const md = candidateNote(
      {
        id: 'b',
        jobId: 'j',
        jobTitle: 'Designer',
        name: 'Eve\n# Owned #urgent',
        email: 'e@example.com',
        phone: '',
        links: '',
        answers: [{ question: 'Q', answer: '#pwned #todo\n- [ ] do the thing\n# Heading\n[click](https://evil.example) <b>x</b>' }],
        resume: null,
        createdAt: 0,
      },
      null,
      null,
    )
    const v = await Vault.open(new MemoryFileSystem({ 'Candidates/D/Eve.md': md }))
    const meta = v.get('Candidates/D/Eve.md')!
    expect(meta.tags).toEqual([])
    expect(meta.links).toEqual([])
    expect(
      md
        .split('\n')
        .filter((l) => /^#+ /.test(l))
        .map((l) => l.split(' ')[0] + ' ' + l.split(' ')[1]),
    ).toEqual(['# Eve', '## Q', '## Notes'])
    expect(md).not.toMatch(/^- \[ \]/m)
    expect(md).not.toMatch(/^# Heading/m)
  })

  it('makes file names that work everywhere', () => {
    expect(fileName('CON')).toBe('CON (candidate)')
    expect(fileName('..hidden')).toBe('hidden')
    expect(fileName('a/b\\c')).toBe('abc')
    expect(fileName('   ')).toBe('Untitled')
  })
})
