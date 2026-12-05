import { afterEach, describe, expect, it, vi } from 'vitest'

/** The module, as it loads on `platform`: it reads navigator.platform once, when it loads, so the test doesn't depend on the machine it runs on */
async function on(platform: string) {
  vi.stubGlobal('navigator', { platform })
  vi.resetModules()
  return import('./tooltip.ts')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('tooltip shortcuts on Windows and Linux', () => {
  it('turns a command hotkey into aria-keyshortcuts', async () => {
    const { hotkeyAria } = await on('Linux x86_64')
    expect(hotkeyAria('Mod-Shift-o')).toBe('Control+Shift+O')
    expect(hotkeyAria('Mod-Alt-ArrowLeft')).toBe('Control+Alt+ArrowLeft')
    expect(hotkeyAria('Mod-\\')).toBe('Control+\\')
    expect(hotkeyAria('Mod-,')).toBe('Control+,')
  })

  it('shows the keys of the first shortcut', async () => {
    const { shortcutKeys } = await on('Win32')
    expect(shortcutKeys('Control+Shift+O')).toEqual(['Ctrl', 'Shift', 'O'])
    expect(shortcutKeys('Control+Shift+Z Control+Y')).toEqual(['Ctrl', 'Shift', 'Z'])
    expect(shortcutKeys('Control+Alt+ArrowLeft')).toEqual(['Ctrl', 'Alt', '←'])
    expect(shortcutKeys('N')).toEqual(['N'])
    expect(shortcutKeys('')).toEqual([])
  })
})

describe('tooltip shortcuts on a Mac', () => {
  it('turns Mod into Command', async () => {
    const { hotkeyAria } = await on('MacIntel')
    expect(hotkeyAria('Mod-Shift-o')).toBe('Meta+Shift+O')
    expect(hotkeyAria('Mod-,')).toBe('Meta+,')
  })

  it('shows the Mac symbols in the Mac order', async () => {
    const { shortcutKeys } = await on('MacIntel')
    expect(shortcutKeys('Meta+Shift+O')).toEqual(['⇧', '⌘', 'O'])
    expect(shortcutKeys('Control+Alt+ArrowLeft')).toEqual(['⌃', '⌥', '←'])
    expect(shortcutKeys('Delete')).toEqual(['⌫'])
  })
})
