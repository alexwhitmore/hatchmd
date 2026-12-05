// Hidden grader for the rename-after-fence eval task. Copied into packages/vault/src before grading.
import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from './index.ts'

async function renamed(text: string) {
  const v = await Vault.open(new MemoryFileSystem({ 'Guide.md': text, 'Old.md': '# Old' }))
  const sources = v.backlinks('Old.md').map((b) => b.note.path)
  await v.rename('Old.md', 'New.md')
  await v.updateLinks(sources.length ? sources : ['Guide.md'], 'Old.md', 'New.md')
  return v.read('Guide.md')
}

describe('eval: links after a code block whose closing fence is longer', () => {
  it('backticks: ``` closed by ````', async () => {
    const text = 'See [[Old]]\n```\n[[Old]] in code\n````\nThen [[Old#Part|alias]]\n'
    expect(await renamed(text)).toBe('See [[New]]\n```\n[[Old]] in code\n````\nThen [[New#Part|alias]]\n')
  })
  it('tildes: ~~~ closed by ~~~~~', async () => {
    expect(await renamed('~~~\n[[Old]]\n~~~~~\n[[Old]]\n')).toBe('~~~\n[[Old]]\n~~~~~\n[[New]]\n')
  })
  it('a shorter fence inside still does not close it', async () => {
    expect(await renamed('````\n```\n[[Old]]\n```\n````\n[[Old]]\n')).toBe('````\n```\n[[Old]]\n```\n````\n[[New]]\n')
  })
  it('a fence of the other kind does not close it', async () => {
    expect(await renamed('```\n~~~\n[[Old]]\n```\n[[Old]]\n')).toBe('```\n~~~\n[[Old]]\n```\n[[New]]\n')
  })
})
