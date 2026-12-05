/** What Settings, Hotkeys checks a recorded shortcut against. Only Settings loads it */
import { hotkeyText, normalizeHotkey, parseHotkey } from '@hatch/ui-dom'

/** A command as Settings, Hotkeys lists it */
export interface BindableCommand {
  id: string
  title: string
  /** The shortcut it comes with */
  defaultHotkey?: string
  /** The shortcut it has now */
  hotkey?: string
}

/** Shortcuts that belong to the editor in a note. They can't be changed, and a command can't take them */
export const EDITOR_KEYS: { title: string; hotkey: string }[] = [
  { title: 'Bold', hotkey: 'Mod-b' },
  { title: 'Italic', hotkey: 'Mod-i' },
  { title: 'Inline code', hotkey: 'Mod-e' },
  { title: 'Strikethrough', hotkey: 'Mod-Shift-x' },
  { title: 'Highlight', hotkey: 'Mod-Shift-h' },
  { title: 'Add a link', hotkey: 'Mod-k' },
  { title: 'Insert block', hotkey: '/' },
  { title: 'Toggle task', hotkey: 'Mod-Enter' },
  { title: 'Move block up', hotkey: 'Mod-Alt-ArrowUp' },
  { title: 'Move block down', hotkey: 'Mod-Alt-ArrowDown' },
  { title: 'Indent list item', hotkey: 'Tab' },
  { title: 'Outdent list item', hotkey: 'Shift-Tab' },
  { title: 'Undo', hotkey: 'Mod-z' },
  { title: 'Redo', hotkey: 'Mod-Shift-z' },
]

/** Shortcuts the system or the browser keeps for itself, and what they do */
const RESERVED: [string, string][] = [
  ['Mod-c', 'copies'],
  ['Mod-v', 'pastes'],
  ['Mod-x', 'cuts'],
  ['Mod-a', 'selects all'],
  ['Mod-z', 'undoes'],
  ['Mod-Shift-z', 'redoes'],
  ['Mod-y', 'redoes'],
  ['Mod-q', 'quits'],
  ['Mod-w', 'closes the window'],
  ['Mod-t', 'opens a tab'],
  ['Mod-r', 'reloads'],
  ['Mod-f', 'finds on the page'],
  ['Mod-h', 'hides the app'],
  ['Mod-m', 'minimizes the window'],
  ['Mod-p', 'opens search'],
  ['Mod-o', 'opens search'],
  ['Mod-Shift-p', 'opens commands'],
]

/**
 * What is wrong with a shortcut someone recorded, in a sentence, or null when
 * it's fine. `mac` decides how keys are named and which are the same
 */
export function hotkeyProblem(hotkey: string, mac: boolean): string | null {
  const { mods, key } = parseHotkey(hotkey)
  const keys = hotkeyText(hotkey, mac)
  const fn = /^F[0-9]{1,2}$/.test(key)
  // Shift alone still types a letter
  if (!fn && !mods.has('mod') && !mods.has('ctrl') && !mods.has('alt') && !mods.has('meta')) return `${keys} types text. Add ${mac ? '⌘, ⌃ or ⌥' : 'Ctrl or Alt'}.`
  const n = normalizeHotkey(hotkey, mac)
  const reserved = RESERVED.find(([h]) => normalizeHotkey(h, mac) === n)
  if (reserved) return `${keys} ${reserved[1]}. Pick another.`
  const editor = EDITOR_KEYS.find((k) => normalizeHotkey(k.hotkey, mac) === n)
  if (editor && editor.hotkey !== 'Mod-k') return `${keys} is ${editor.title.toLowerCase()} in notes. Pick another.`
  return null
}

/** The other command that already has `hotkey`, if one does */
export function hotkeyOwner(hotkey: string, id: string, cmds: BindableCommand[], mac: boolean): BindableCommand | null {
  const n = normalizeHotkey(hotkey, mac)
  return cmds.find((c) => c.id !== id && c.hotkey && normalizeHotkey(c.hotkey, mac) === n) ?? null
}
