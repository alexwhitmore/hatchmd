import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { candidateVars, emailTemplates, fillTemplate, mailtoLink, TEMPLATES, withEmailLine, writeStarterTemplates } from './careersMail.ts'

describe('candidate email', () => {
  it('fills templates and leaves unknown fields as they are', () => {
    expect(fillTemplate('Hi {{name}}, {{ role }} at {{company}} {{other}}', { name: 'Sam', role: 'Designer', company: 'Acme' })).toBe('Hi Sam, Designer at Acme {{other}}')
  })

  it('takes the first name and an unlinked role from the note', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Candidates/Designer/Sam Lee.md': '---\nrole: "[[Designer]]"\napplication: "a1"\nemail: "sam@example.com"\n---\n# Sam Lee\n' }))
    expect(candidateVars(v.get('Candidates/Designer/Sam Lee.md')!, 'Acme', 'Kim')).toMatchObject({ name: 'Sam', fullname: 'Sam Lee', role: 'Designer', company: 'Acme', sender: 'Kim' })
  })

  it('offers starter templates without writing them, and writes them only when asked, never over the team’s own', async () => {
    const v = await Vault.open(new MemoryFileSystem({}))
    const first = await emailTemplates(v)
    expect(first.map((t) => t.name)).toEqual(['Application received', 'Invite to interview', 'Not moving forward', 'Offer'])
    expect(first[0]!.subject).toBe('We got your application for {{role}}')
    expect(v.allNotes()).toHaveLength(0)
    expect(await writeStarterTemplates(v)).toBe(`${TEMPLATES}/Application received.md`)
    expect(await v.read(`${TEMPLATES}/Offer.md`)).toContain('publish: false')
    const w = await Vault.open(new MemoryFileSystem({ [`${TEMPLATES}/Ours.md`]: '---\nsubject: Hello\n---\nOur words\n' }))
    expect(await emailTemplates(w)).toEqual([{ name: 'Ours', subject: 'Hello', body: 'Our words' }])
    await writeStarterTemplates(w)
    expect(await w.read(`${TEMPLATES}/Ours.md`)).toContain('Our words')
  })

  it('makes a mailto link mail apps read the same way', () => {
    expect(mailtoLink(' sam@example.com', 'Next step & more', 'Hi Sam,\n\nThanks?')).toBe('mailto:sam%40example.com?subject=Next%20step%20%26%20more&body=Hi%20Sam%2C%0D%0A%0D%0AThanks%3F')
  })

  it('adds sent emails under one Emails section', () => {
    const note = '---\nstage: Screen\n---\n# Sam\n\n## Notes\n\nGood call.\n'
    const once = withEmailLine(note, '2026-12-01: Hello (sent by Kim)')
    expect(once).toBe(`${note.trimEnd()}\n\n## Emails\n\n- 2026-12-01: Hello (sent by Kim)\n`)
    const twice = withEmailLine(once, '2026-12-02: Again (sent by Kim)')
    expect(twice).toBe(`${note.trimEnd()}\n\n## Emails\n\n- 2026-12-01: Hello (sent by Kim)\n- 2026-12-02: Again (sent by Kim)\n`)
    // A section followed by another heading keeps that heading
    const middle = withEmailLine('# Sam\n\n## Emails\n\n- one\n\n## Notes\n\nx\n', 'two')
    expect(middle).toBe('# Sam\n\n## Emails\n\n- one\n- two\n\n## Notes\n\nx\n')
  })
})
