import type { TreeNode } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { withPages } from './treePages.ts'

const note = (path: string): TreeNode => ({ name: path.split('/').pop()!.replace(/\.md$/, ''), path, kind: 'note' })
const folder = (path: string, children: TreeNode[] = []): TreeNode => ({ name: path.split('/').pop()!, path, kind: 'folder', children })

describe('pages inside a note', () => {
  it('folds a folder into the note of the same name', () => {
    const pages = folder('Projects/Cabin', [note('Projects/Cabin/Untitled.md')])
    const items = withPages([pages, note('Projects/Cabin.md'), note('Projects/Trip.md')])
    expect(items.map((i) => i.node.path)).toEqual(['Projects/Cabin.md', 'Projects/Trip.md'])
    expect(items[0]!.pages).toBe(pages)
    expect(items[1]!.pages).toBeUndefined()
  })

  it('leaves a folder alone when no note shares its name', () => {
    const items = withPages([folder('Journal'), note('Journals.md')])
    expect(items.map((i) => i.node.path)).toEqual(['Journal', 'Journals.md'])
  })

  it('keeps folders that must stay rows of their own', () => {
    const items = withPages([folder('Candidates'), note('Candidates.md')], new Set(['Candidates']))
    expect(items.map((i) => i.node.path)).toEqual(['Candidates', 'Candidates.md'])
    expect(items[1]!.pages).toBeUndefined()
  })

  it('does not join a canvas or a collection', () => {
    const items = withPages([folder('Board'), { name: 'Board', path: 'Board.canvas', kind: 'canvas' }])
    expect(items).toHaveLength(2)
  })
})
