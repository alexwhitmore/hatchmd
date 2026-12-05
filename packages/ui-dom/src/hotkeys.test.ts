import { describe, expect, it } from 'vitest'
import { eventHotkey, hotkeyKeys, hotkeyText, keysElement, matchHotkey, normalizeHotkey, parseHotkey } from './hotkeys.ts'

/** A key press, as the browser reports it */
const press = (key: string, code: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
  ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent

describe('hotkey labels', () => {
  it("writes a Mac's keys as symbols in Apple's order, the letter uppercase", () => {
    expect(hotkeyKeys('Mod-Shift-g', true)).toEqual(['⇧', '⌘', 'G'])
    expect(hotkeyKeys('Mod-Alt-m', true)).toEqual(['⌥', '⌘', 'M'])
    expect(hotkeyKeys('Shift-Mod-e', true)).toEqual(['⇧', '⌘', 'E'])
    expect(hotkeyKeys('Ctrl-Alt-Shift-Mod-k', true)).toEqual(['⌃', '⌥', '⇧', '⌘', 'K'])
    expect(hotkeyKeys('Mod-Enter', true)).toEqual(['⌘', '↵'])
    expect(hotkeyKeys('Mod-Alt-ArrowUp', true)).toEqual(['⌥', '⌘', '↑'])
    expect(hotkeyText('Mod-Shift-d', true)).toBe('⇧⌘D')
  })

  it('writes Windows and Linux keys as words joined by +', () => {
    expect(hotkeyKeys('Mod-Shift-g', false)).toEqual(['Ctrl', 'Shift', 'G'])
    expect(hotkeyKeys('Mod-Alt-m', false)).toEqual(['Ctrl', 'Alt', 'M'])
    expect(hotkeyText('Mod-Enter', false)).toBe('Ctrl+Enter')
    expect(hotkeyText('Mod-\\', false)).toBe('Ctrl+\\')
  })

  it('reads the minus key and modifiers with no key yet', () => {
    expect(parseHotkey('Mod--').key).toBe('-')
    expect(hotkeyKeys('Mod--', true)).toEqual(['⌘', '-'])
    expect(hotkeyKeys('Mod-Shift-', true)).toEqual(['⇧', '⌘'])
  })

  it('makes one keycap per key, with a quiet + between them off a Mac', () => {
    // Just enough of a document to see what it builds
    interface Node {
      tag: string
      className: string
      textContent: string
      kids: Node[]
      append(...n: Node[]): void
    }
    const doc = {
      createElement: (tag: string): Node => ({
        tag,
        className: '',
        textContent: '',
        kids: [],
        append(...n) {
          this.kids.push(...n)
        },
      }),
    } as unknown as Document
    const show = (n: unknown) => (n as Node).kids.map((k) => (k.tag === 'kbd' ? `[${k.textContent}]` : k.className === 'h-keys-plus' ? k.textContent : '?')).join('')
    expect(show(keysElement(doc, ['⇧', '⌘', 'G'], true))).toBe('[⇧][⌘][G]')
    expect(show(keysElement(doc, ['Ctrl', 'K'], false))).toBe('[Ctrl]+[K]')
  })
})

describe('hotkeys from key presses', () => {
  it('records by the key under the finger, so ⌥ and Shift still name it', () => {
    expect(eventHotkey(press('©', 'KeyG', { metaKey: true, altKey: true }), true)).toBe('Mod-Alt-g')
    expect(eventHotkey(press('?', 'Slash', { ctrlKey: true, shiftKey: true }), false)).toBe('Mod-Shift-/')
    expect(eventHotkey(press('Meta', 'MetaLeft', { metaKey: true }), true)).toBeNull()
    expect(eventHotkey(press('k', 'KeyK', { ctrlKey: true }), true)).toBe('Ctrl-k')
  })

  it('matches what was pressed, whatever order the hotkey was written in', () => {
    expect(matchHotkey('Mod-Shift-g', press('G', 'KeyG', { metaKey: true, shiftKey: true }), true)).toBe(true)
    expect(matchHotkey('Shift-Mod-g', press('G', 'KeyG', { metaKey: true, shiftKey: true }), true)).toBe(true)
    expect(matchHotkey('Mod-g', press('G', 'KeyG', { metaKey: true, shiftKey: true }), true)).toBe(false)
    expect(matchHotkey('Mod-Alt-[', press('“', 'BracketLeft', { metaKey: true, altKey: true }), true)).toBe(true)
    expect(matchHotkey('Mod-k', press('k', 'KeyK', { ctrlKey: true }), false)).toBe(true)
    expect(matchHotkey('Mod-k', press('k', 'KeyK', { ctrlKey: true }), true)).toBe(false)
  })

  it('counts Ctrl and Mod as the same key off a Mac only', () => {
    expect(normalizeHotkey('Ctrl-Shift-k', false)).toBe(normalizeHotkey('Mod-Shift-k', false))
    expect(normalizeHotkey('Ctrl-Shift-k', true)).not.toBe(normalizeHotkey('Mod-Shift-k', true))
  })
})
