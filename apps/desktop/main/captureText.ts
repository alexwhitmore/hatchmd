/**
 * Quick capture: what a capture adds to the vault's capture note, and the
 * shortcut that opens the capture box, written for Electron. No Electron
 * here, so it is tested on its own (captureText.test.ts).
 */

/** The note captures go to, at the vault's top */
export const CAPTURE_NOTE = 'Inbox.md'
/**
 * ⌥⇧Space (Alt+Shift+Space on Windows and Linux). Common apps claim the
 * neighbours: ⌘Space Spotlight or Raycast, ⌥Space ChatGPT, Alfred and Raycast,
 * ⇧⌘Space 1Password, ⌃Space and ⌃⌥Space Things and input sources, and
 * ⌃⌥ is VoiceOver's own key pair. ⇧⌘Space and Ctrl+Shift+Space were the first
 * choice until 1Password answered instead.
 */
export const CAPTURE_HOTKEY = 'Alt-Shift-Space'
/** Longest capture kept, in characters: a pasted chat answer fits, a whole book doesn't */
export const CAPTURE_MAX = 100_000

/**
 * `# Name` alone switches the section new captures go to (and makes it, if
 * it's new). `#` alone or `# Inbox` goes back to no section: the end of the
 * note. Undefined when the text is a capture, not a section switch.
 */
export function sectionCommand(text: string): string | null | undefined {
  const t = text.trim()
  if (t.includes('\n')) return undefined
  if (t === '#') return null
  const m = /^#\s+(\S.{0,79})$/.exec(t)
  if (!m) return undefined
  const name = m[1]!.trim().replace(/\s+/g, ' ')
  return name.toLowerCase() === 'inbox' ? null : name
}

const LIST = /^\s*([-*+]|\d+[.)]) /
const UNDER_ITEM = /^\s{2,}\S/

/** For each line, whether it's inside a fenced code block, where a `#` line is code and never a heading */
function fenced(lines: string[]): boolean[] {
  const out: boolean[] = []
  let fence: string | null = null
  for (const l of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(l)
    if (fence) {
      out.push(true)
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !l.slice(m[0].length).trim()) fence = null
    } else {
      if (m) fence = m[1]!
      out.push(!!m)
    }
  }
  return out
}

/** Headings start at the line's start: one indented under a capture is part of that capture */
const isHeading = (line: string) => /^#{1,6}(\s|$)/.test(line)
/** `## Name` at the start of a line (an indented one is part of an earlier capture) */
function isSection(line: string, name: string): boolean {
  const m = /^##\s+(.*?)(\s+#+)?\s*$/.exec(line)
  return !!m && m[1]!.trim().toLowerCase() === name.toLowerCase()
}

/**
 * A capture as one task line. Lines after the first are indented under it, so a
 * pasted answer stays one item and its own `##` lines never become headings.
 */
function captureLines(text: string): string[] {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/^(\s*\n)+/, '')
    .replace(/\s+$/, '')
    .split('\n')
  const [first = '', ...rest] = lines
  return [`- [ ] ${first.trim()}`, ...rest.map((l) => (l.trim() ? `  ${l}` : ''))]
}

/** A task added right after a list item (or a line under one) joins that list. Anything else gets a blank line first */
const joinsList = (last: string) => LIST.test(last) || UNDER_ITEM.test(last)

/** The note as lines, its line ending, and whether it ended in a line break */
function split(note: string): { lines: string[]; eol: string } {
  const eol = note.includes('\r\n') ? '\r\n' : '\n'
  const lines = note.split(/\r?\n/)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  if (lines.length === 1 && lines[0] === '') lines.pop()
  return { lines, eol }
}

/**
 * The capture note with `text` added at the end of `section` (at the end of the
 * note when there is none). Lines already there stay as they are, line endings
 * included. A missing section is added at the end. A missing note starts with a title.
 */
export function addCapture(note: string | null, text: string, section?: string | null): string {
  const add = captureLines(text)
  const { lines, eol } = split(note ?? '# Inbox\n')
  const code = fenced(lines)
  const at = section ? lines.findIndex((l, i) => !code[i] && isSection(l, section)) : -1
  // No section picked: the top part of the note, above its first section, so a capture never lands inside the last one
  const firstSection = section ? -1 : lines.findIndex((l, i) => !code[i] && /^##(\s|$)/.test(l))
  if (firstSection >= 0) {
    let insert = firstSection
    while (insert > 0 && !lines[insert - 1]!.trim()) insert--
    const prev = lines[insert - 1]
    const gap = prev !== undefined && !joinsList(prev) ? [''] : []
    const sep = insert === firstSection ? [''] : []
    return [...lines.slice(0, insert), ...gap, ...add, ...sep, ...lines.slice(insert)].join(eol) + eol
  }
  if (at < 0) {
    // After everything: what's there stays byte for byte, so the app with the note open sees a plain append
    const last = lines[lines.length - 1]
    const head = section ? [`## ${section}`, ''] : []
    const gap = last?.trim() && (section || !joinsList(last)) ? [''] : []
    return [...lines, ...gap, ...head, ...add].join(eol) + eol
  }
  // The section ends at the next heading outside code
  let end = lines.findIndex((l, i) => i > at && !code[i] && isHeading(l))
  if (end < 0) end = lines.length
  // After the section's last line, before any blank lines that lead to the next heading
  let insert = end
  while (insert > at + 1 && !lines[insert - 1]!.trim()) insert--
  const prev = lines[insert - 1]!
  const gap = insert === at + 1 || !joinsList(prev) ? [''] : []
  const sep = end < lines.length && insert === end ? [''] : []
  return [...lines.slice(0, insert), ...gap, ...add, ...sep, ...lines.slice(insert)].join(eol) + eol
}

/** The capture note with `section` added at its end, or null when it's there already */
export function addSection(note: string | null, section: string): string | null {
  const { lines, eol } = split(note ?? '# Inbox\n')
  const code = fenced(lines)
  if (lines.some((l, i) => !code[i] && isSection(l, section))) return null
  const last = lines[lines.length - 1]
  return [...lines, ...(last?.trim() ? [''] : []), `## ${section}`].join(eol) + eol
}

/** True when the note's properties say `locked: true` (the lock in the note's menu) */
export function isLocked(note: string | null): boolean {
  const m = note ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(note) : null
  return !!m && /^locked:\s*true\s*$/m.test(m[1]!)
}

const KEYS: Record<string, string> = {
  Space: 'Space',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  '+': 'Plus',
}

/**
 * A hotkey as Hatch writes it ("Mod-Shift-Space") as an Electron accelerator
 * ("CommandOrControl+Shift+Space"). The shortcut works in every app, so it
 * needs two modifiers, one of them ⌘, Ctrl or ⌥: ⌘C, ⌘Space and ⌥Tab stay
 * theirs. A function key needs one. Tab, Enter, Escape and Backspace are never
 * taken. Null for a shortcut that doesn't qualify.
 */
export function toAccelerator(hotkey: unknown): string | null {
  if (typeof hotkey !== 'string' || hotkey.length > 40) return null
  const minus = hotkey.endsWith('--')
  const parts = (minus ? hotkey.slice(0, -1) : hotkey).split('-').filter(Boolean)
  const key = minus ? '-' : parts.pop()
  if (!key) return null
  const mods = new Set(parts.map((p) => p.toLowerCase()))
  for (const m of mods) if (!['mod', 'ctrl', 'meta', 'alt', 'shift'].includes(m)) return null
  if (!['mod', 'ctrl', 'meta', 'alt'].some((m) => mods.has(m))) return null
  const fn = /^F([1-9]|1[0-9]|2[0-4])$/.test(key)
  if (mods.size < (fn ? 1 : 2)) return null
  let k: string
  if (fn) k = key
  else if (KEYS[key]) k = KEYS[key]
  else if (/^[a-z0-9]$/i.test(key)) k = key.toUpperCase()
  else if (/^[-=,./;'`[\]\\]$/.test(key)) k = key
  else return null
  const names: string[] = []
  if (mods.has('mod')) names.push('CommandOrControl')
  if (mods.has('ctrl')) names.push('Control')
  if (mods.has('meta')) names.push('Super')
  if (mods.has('alt')) names.push('Alt')
  if (mods.has('shift')) names.push('Shift')
  return [...names, k].join('+')
}
