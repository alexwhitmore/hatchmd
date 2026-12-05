import { describe, expect, it } from 'vitest'
import { creationFolder, folderForClick, folderOfActive } from './treeFolder.ts'

describe('current folder', () => {
  it('follows the open note when nothing was picked', () => {
    expect(creationFolder(null, null)).toBe('')
    expect(creationFolder(null, 'Welcome.md')).toBe('')
    expect(creationFolder(null, 'Projects/Cabin.md')).toBe('Projects')
    expect(creationFolder(null, 'A/B/c.canvas')).toBe('A/B')
    expect(folderOfActive('/board:Projects')).toBe('Projects')
  })

  it('uses the folder picked in the tree', () => {
    expect(creationFolder({ path: 'Journal', at: 'Projects/Cabin.md' }, 'Projects/Cabin.md')).toBe('Journal')
  })

  it('goes to the top of the vault when empty space was clicked', () => {
    expect(creationFolder({ path: '', at: 'Projects/Cabin.md' }, 'Projects/Cabin.md')).toBe('')
  })

  it('follows the open note again once another note is opened', () => {
    expect(creationFolder({ path: 'Journal', at: 'Projects/Cabin.md' }, 'Welcome.md')).toBe('')
    expect(creationFolder({ path: '', at: null }, 'Projects/Cabin.md')).toBe('Projects')
  })

  it('ignores a picked folder that is gone', () => {
    expect(creationFolder({ path: 'Gone', at: 'Projects/Cabin.md' }, 'Projects/Cabin.md', (f) => f !== 'Gone')).toBe('Projects')
  })

  it('maps a click to a folder', () => {
    expect(folderForClick({ kind: 'folder', path: 'Projects' })).toBe('Projects')
    expect(folderForClick({ kind: 'note', path: 'Projects/Cabin.md' })).toBe('Projects')
    expect(folderForClick({ kind: 'canvas', path: 'Board.canvas' })).toBe('')
    expect(folderForClick(null)).toBe('')
  })
})
