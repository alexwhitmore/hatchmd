import { describe, expect, it } from 'vitest'
import { hotkeyText } from '@hatch/ui-dom'
import { hotkeyOf, withHotkeys } from './hotkeys.ts'
import { sidebarHotkey } from './commands.ts'
import { hotkeyOwner, hotkeyProblem, hotkeyWarning } from './components/settings/hotkeyRules.ts'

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

  it('warns, without refusing, about shortcuts other apps take for the whole system', () => {
    expect(hotkeyWarning('Mod-\\', true)).toBe('⌘\\ also fills passwords in 1Password, so it may not reach Hatch.')
    expect(hotkeyWarning('Ctrl-\\', false)).toBe('Ctrl+\\ also fills passwords in 1Password, so it may not reach Hatch.')
    expect(hotkeyWarning('Alt-Space', true)).toContain('Raycast')
    expect(hotkeyWarning('Alt-Space', false)).toContain('PowerToys')
    expect(hotkeyWarning('Mod-Space', false)).toContain('input language')
    expect(hotkeyWarning('Mod-Shift-3', false)).toBeNull()
    expect(hotkeyProblem('Mod-\\', true)).toBeNull()
    expect(hotkeyWarning('Mod-Shift-g', true)).toBeNull()
  })

  it("toggles the sidebar with keys 1Password doesn't take", () => {
    const mac = { platform: { os: 'mac' } } as Parameters<typeof sidebarHotkey>[0]
    const pc = { platform: { os: 'windows' } } as Parameters<typeof sidebarHotkey>[0]
    expect(sidebarHotkey(mac)).toBe('Ctrl-Mod-s')
    expect(hotkeyText(sidebarHotkey(mac), true)).toBe('⌃⌘S')
    expect(hotkeyText(sidebarHotkey(pc), false)).toBe('Ctrl+Shift+\\')
    expect(hotkeyWarning(sidebarHotkey(mac), true)).toBeNull()
    expect(hotkeyWarning(sidebarHotkey(pc), false)).toBeNull()
    expect(hotkeyProblem(sidebarHotkey(pc), false)).toBeNull()
  })
})
