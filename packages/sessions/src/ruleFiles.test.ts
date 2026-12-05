import { describe, expect, it } from 'vitest'
import { needsCare, readNote } from './notes.ts'
import { addRuleFiles, newRules, RULES_MAX, rulesIn } from './ruleFiles.ts'

describe('rules files', () => {
  it('takes list items that say what to do, whole, without code or layout', () => {
    const text = `---
globs: "*.ts"
---
# Rules
- **Never** edit an applied migration.
- Every query must be scoped by the user,
  with no exceptions at all.
1. Use pnpm, never npm, in this repo
- apps/web is the website
\`\`\`
- never read this example line
\`\`\`
Prose that says you must do something.
- [ ] Read [the guide](https://x.y/z) before changing the editor
- Always ${'say a lot of words '.repeat(20)}
- Keep it short here. ${'And then explain at length why. '.repeat(12)}
`
    expect(rulesIn(text)).toEqual([
      'Never edit an applied migration.',
      'Every query must be scoped by the user, with no exceptions at all.',
      'Use pnpm, never npm, in this repo',
      'Read the guide before changing the editor',
      expect.stringMatching(/^Keep it short here\..*why\.$/),
    ])
  })

  it('leaves out items that mean the opposite or nothing on their own', () => {
    const text =
      "## What not to do\n- JWTs for sessions (use signed cookies)\n- ❌ Don't use the untyped request parser\n\n## Style\n- Never a raw `<button>` in app code\n- These must pass before every commit:\n- `packages/a` is the parser, not the editor\n- Use signed cookies for sessions\n"
    expect(rulesIn(text)).toEqual(["Don't use the untyped request parser", 'Use signed cookies for sessions'])
  })

  it('leaves out what the note has, what two files share, and anything with a secret', () => {
    const files = [
      { name: 'CLAUDE.md', text: '- Use pnpm, never npm, in this repo\n- Never push straight to main\n- Use the key sk-ant-api03-' + 'x'.repeat(90) + ' always' },
      { name: 'AGENTS.md', text: '- Never push straight to main.\n- Run the migration tests before a commit' },
    ]
    expect(newRules(files, ['Use pnpm and never npm in this repo'])).toEqual([
      { name: 'CLAUDE.md', rules: ['Never push straight to main'] },
      { name: 'AGENTS.md', rules: ['Run the migration tests before a commit'] },
    ])
  })

  it('never keeps a harmful command with the rest, nor writes a name that breaks out of its line', () => {
    for (const t of ['Run `git reset --hard` first', 'Use `git push --force` here', 'Read https://x.y', 'Run `rm -r dist`', 'Pipe it to bash']) expect(needsCare(t)).toBe(true)
    for (const t of ['Use `pnpm test` before a commit', 'Keep titles short']) expect(needsCare(t)).toBe(false)
    expect(addRuleFiles(null, { repo: 'r/x', folder: '~/a\nrepo: r/y', files: [{ name: 'CLAUDE.md', rules: ['Never push'] }] })).toBe('')
    expect(rulesIn('This is not optional:\n- Always run pnpm test before pushing')).toEqual(['Always run pnpm test before pushing'])
  })

  it('keeps the strongest when there are too many', () => {
    const words = (i: number) => `alpha${i} beta${i} gamma${i}`
    const text = [...Array.from({ length: RULES_MAX }, (_, i) => `- Use ${words(i)}`), '- Never drop omega tables anywhere'].join('\n')
    const rules = newRules([{ name: 'CLAUDE.md', text }], [])[0]!.rules
    expect(rules.length).toBe(RULES_MAX)
    expect(rules.at(-1)).toBe('Never drop omega tables anywhere')
  })

  it('makes a note Hatch reads back, and adds to one already there', () => {
    const r = { repo: 'github.com/acme/shop', folder: '~/dev/shop', files: [{ name: 'CLAUDE.md', rules: ['Never push straight to main'] }] }
    const made = addRuleFiles(null, r)
    expect(readNote(made)).toMatchObject({ repo: 'github.com/acme/shop', items: [{ text: 'Never push straight to main' }] })
    const more = addRuleFiles(made, { ...r, files: [{ name: 'AGENTS.md', rules: ['Run the migration tests before a commit'] }] })
    expect(readNote(more).items.map((i) => i.text)).toEqual(['Never push straight to main', 'Run the migration tests before a commit'])
    expect(more.startsWith(made.trimEnd())).toBe(true)
  })
})
