/**
 * Hotkeys, the way commands write them: "Mod-Shift-g". Mod is ⌘ on a Mac and
 * Ctrl elsewhere. One place reads, matches, records and labels them, so the
 * Hotkeys settings, menus, the palette and tooltips always agree.
 *
 * Labels follow each system's own convention:
 * - Mac: symbols in Apple's order ⌃⌥⇧⌘, then the key, uppercase ("⇧⌘G").
 * - Windows and Linux: words in the order Ctrl, Win, Alt, Shift ("Ctrl+Shift+G").
 *
 * Shown as keys, each one is its own keycap ({@link keysElement}, `Keys` in
 * the app), with a quiet "+" between them on Windows and Linux.
 */

export const isMacDevice = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform)

const MODIFIERS = ['mod', 'ctrl', 'meta', 'alt', 'shift'] as const
type Modifier = (typeof MODIFIERS)[number]

/** A hotkey taken apart by {@link parseHotkey} */
export interface ParsedHotkey {
  mods: Set<Modifier>
  /** The key: a lowercase letter or digit, a symbol, or a name such as "ArrowUp" */
  key: string
}

/** "Mod-Shift-g" as its parts. "Mod--" is the minus key, and "Mod-Shift-" is modifiers with no key yet */
export function parseHotkey(hotkey: string): ParsedHotkey {
  const minus = hotkey.endsWith('--') || hotkey === '-'
  // "Mod-Shift-": modifiers held with no key yet
  const modsOnly = !minus && hotkey.endsWith('-')
  const parts = (minus ? hotkey.slice(0, -1) : hotkey).split('-').filter(Boolean)
  const key = minus ? '-' : modsOnly ? '' : (parts.pop() ?? '')
  const mods = new Set<Modifier>()
  for (const p of parts) {
    const l = p.toLowerCase()
    if ((MODIFIERS as readonly string[]).includes(l)) mods.add(l as Modifier)
    else if (l === 'cmd') mods.add('mod')
    else if (l === 'control') mods.add('ctrl')
    else if (l === 'option') mods.add('alt')
  }
  return { mods, key: key.length === 1 ? key.toLowerCase() : key }
}

/**
 * One spelling for each shortcut, to compare two of them: modifiers in a fixed
 * order, the letter lowercase. Off a Mac, Ctrl is the same key as Mod
 */
export function normalizeHotkey(hotkey: string, mac = isMacDevice): string {
  const { mods, key } = parseHotkey(hotkey)
  if (!mac && mods.has('ctrl')) {
    mods.delete('ctrl')
    mods.add('mod')
  }
  if (mac && mods.has('meta')) {
    mods.delete('meta')
    mods.add('mod')
  }
  const name = { mod: 'Mod', ctrl: 'Ctrl', meta: 'Meta', alt: 'Alt', shift: 'Shift' }
  return [...MODIFIERS.filter((m) => mods.has(m)).map((m) => name[m]), key].join('-')
}

const CODE_KEYS: Record<string, string> = {
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  IntlBackslash: '\\',
}

/**
 * The key an event pressed, by where it is on the keyboard rather than what it
 * typed, so ⌥ on a Mac ("å") and Shift ("?") still read as the key under them
 */
export function eventKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  const c = e.code ?? ''
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase()
  if (/^(Digit|Numpad)[0-9]$/.test(c)) return c.slice(-1)
  if (CODE_KEYS[c]) return CODE_KEYS[c]
  if (c === 'Space' || e.key === ' ') return 'Space'
  if (/^(Arrow(Up|Down|Left|Right)|Enter|NumpadEnter|Tab|Backspace|Delete|Escape|Home|End|PageUp|PageDown|F[0-9]{1,2})$/.test(c)) return c === 'NumpadEnter' ? 'Enter' : c
  const k = e.key ?? ''
  return k.length === 1 ? k.toLowerCase() : k
}

/** Keys that are only modifiers: pressed alone, they are not a shortcut yet */
export const isModifierKey = (key: string) => ['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn', 'OS', 'AltGraph', 'Hyper', 'Super'].includes(key)

/** The shortcut a key press makes, as a hotkey ("Mod-Shift-g"). Null while only modifiers are down */
export function eventHotkey(e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMacDevice): string | null {
  if (isModifierKey(e.key)) return null
  const parts: string[] = []
  if (mac ? e.metaKey : e.ctrlKey) parts.push('Mod')
  if (mac && e.ctrlKey) parts.push('Ctrl')
  if (!mac && e.metaKey) parts.push('Meta')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  parts.push(eventKey(e))
  return parts.join('-')
}

/** Does a key press match a hotkey such as "Mod-Shift-d"? */
export function matchHotkey(hotkey: string, e: KeyboardEvent, mac = isMacDevice): boolean {
  const pressed = eventHotkey(e, mac)
  if (!pressed) return false
  const want = normalizeHotkey(hotkey, mac)
  if (normalizeHotkey(pressed, mac) === want) return true
  // A symbol that sits on another key in this layout ("/" on a German keyboard): what it typed counts too
  const typed = e.key.length === 1 ? e.key.toLowerCase() : ''
  if (!typed || typed === eventKey(e)) return false
  return normalizeHotkey([...parseHotkey(pressed).mods, typed].join('-'), mac) === want
}

/** Modifier symbols on a Mac, in Apple's order */
const MAC_MODS: [Modifier, string][] = [
  ['ctrl', '⌃'],
  ['alt', '⌥'],
  ['shift', '⇧'],
  ['mod', '⌘'],
]
/** Modifier words elsewhere, in the order Windows writes them */
const PC_MODS: [Modifier, string][] = [
  ['mod', 'Ctrl'],
  ['meta', 'Win'],
  ['alt', 'Alt'],
  ['shift', 'Shift'],
]

/** How a key is labelled on a keycap */
export function keyLabel(key: string, mac = isMacDevice): string {
  const named: Record<string, [string, string]> = {
    ArrowLeft: ['←', '←'],
    ArrowRight: ['→', '→'],
    ArrowUp: ['↑', '↑'],
    ArrowDown: ['↓', '↓'],
    Enter: ['↵', 'Enter'],
    Escape: ['Esc', 'Esc'],
    Backspace: ['⌫', 'Backspace'],
    Delete: ['⌦', 'Delete'],
    Tab: ['Tab', 'Tab'],
    Space: ['Space', 'Space'],
    ' ': ['Space', 'Space'],
    PageUp: ['Page Up', 'Page Up'],
    PageDown: ['Page Down', 'Page Down'],
  }
  if (named[key]) return named[key][mac ? 0 : 1]
  return key.length === 1 ? key.toUpperCase() : key
}

/** The keys of a hotkey, one label per keycap: ["⇧", "⌘", "G"] on a Mac, ["Ctrl", "Shift", "G"] elsewhere */
export function hotkeyKeys(hotkey: string, mac = isMacDevice): string[] {
  const { mods, key } = parseHotkey(hotkey)
  if (mods.has('meta') && mac) mods.add('mod')
  if (mods.has('ctrl') && !mac) mods.add('mod')
  const labels = (mac ? MAC_MODS : PC_MODS).filter(([m]) => mods.has(m)).map(([, l]) => l)
  return key ? [...labels, keyLabel(key, mac)] : labels
}

/** A hotkey as one line of text: "⇧⌘G" on a Mac, "Ctrl+Shift+G" elsewhere */
export function hotkeyText(hotkey: string, mac = isMacDevice): string {
  return hotkeyKeys(hotkey, mac).join(mac ? '' : '+')
}

/** Keycaps for `keys`, the markup `Keys` makes in React: one <kbd> each, a quiet "+" between them off a Mac */
export function keysElement(doc: Document, keys: string[], mac = isMacDevice): HTMLElement {
  const box = doc.createElement('span')
  box.className = 'h-keys'
  keys.forEach((k, i) => {
    if (i && !mac) {
      const plus = doc.createElement('span')
      plus.className = 'h-keys-plus'
      plus.textContent = '+'
      box.append(plus)
    }
    const kbd = doc.createElement('kbd')
    kbd.textContent = k
    box.append(kbd)
  })
  return box
}
