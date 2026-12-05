import { describe, expect, it } from 'vitest'
import { hotkeyOf, withHotkeys } from './hotkeys.ts'
import { hotkeyOwner, hotkeyProblem } from './components/settings/hotkeyRules.ts'

describe('changed shortcuts', () => {
  it("uses the person's shortcut, none, or the one a command comes with", () => {
    const overrides = { 'app:new': 'Mod-Alt-n', 'graph:open': null }
    expect(hotkeyOf(overrides, 'app:new', 'Mod-n')).toBe('Mod-Alt-n')
    expect(hotkeyOf(overrides, 'graph:open', 'Mod-Shift-g')).toBeUndefined()
    expect(hotkeyOf(overrides, 'app:search', 'Mod-k')).toBe('Mod-k')
    expect(
      withHotkeys(
        [
          { id: 'graph:open', hotkey: 'Mod-Shift-g' },
          { id: 'app:search', hotkey: 'Mod-k' },
        ],
        overrides,
      ),
    ).toEqual([
      { id: 'graph:open', hotkey: undefined },
      { id: 'app:search', hotkey: 'Mod-k' },
    ])
  })

  it('ignores a saved value that is not a shortcut', () => {
    expect(hotkeyOf({ 'app:new': 42 as unknown as string }, 'app:new', 'Mod-n')).toBeUndefined()
  })

  it('turns down shortcuts that type, belong to the system, or to the editor', () => {
    expect(hotkeyProblem('Shift-g', true)).toBe('⇧G types text. Add ⌘, ⌃ or ⌥.')
    expect(hotkeyProblem('g', false)).toBe('G types text. Add Ctrl or Alt.')
    expect(hotkeyProblem('Mod-c', true)).toBe('⌘C copies. Pick another.')
    expect(hotkeyProblem('Mod-b', false)).toBe('Ctrl+B is bold in notes. Pick another.')
    expect(hotkeyProblem('Mod-Shift-g', true)).toBeNull()
    expect(hotkeyProblem('F5', true)).toBeNull()
  })

  it('finds the command that already has a shortcut, but not the one being changed', () => {
    const cmds = [
      { id: 'graph:open', title: 'Open graph', hotkey: 'Mod-Shift-g' },
      { id: 'app:new', title: 'New note', hotkey: 'Mod-n' },
    ]
    expect(hotkeyOwner('Shift-Mod-g', 'app:new', cmds, true)?.id).toBe('graph:open')
    expect(hotkeyOwner('Mod-n', 'app:new', cmds, true)).toBeNull()
    expect(hotkeyOwner('Ctrl-n', 'x', cmds, false)?.id).toBe('app:new')
  })
})
