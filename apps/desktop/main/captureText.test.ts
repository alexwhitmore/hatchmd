import { describe, expect, it } from 'vitest'
import { addCapture, addSection, CAPTURE_HOTKEY, isLocked, sectionCommand, toAccelerator } from './captureText.ts'

describe('addCapture', () => {
  it('starts a new note with a title', () => {
    expect(addCapture(null, 'Try TOML')).toBe('# Inbox\n\n- [ ] Try TOML\n')
    expect(addCapture(null, 'Try TOML', 'Config')).toBe('# Inbox\n\n## Config\n\n- [ ] Try TOML\n')
  })

  it('adds to the end and keeps what is there byte for byte, so it reads as an append', () => {
    const note = '# Inbox\n\nSome *notes*  \n\n- [x] Done\n- [ ] Open\n\n\n'
    const out = addCapture(note, 'Next')
    expect(out.startsWith(note)).toBe(true)
    expect(out).toBe(`${note}- [ ] Next\n`)
    expect(addCapture('# Inbox\n\n- [ ] Open', 'Next')).toBe('# Inbox\n\n- [ ] Open\n- [ ] Next\n')
  })

  it('keeps a pasted answer as one item, its headings indented', () => {
    expect(addCapture('', '  \nAnswer\n\n## Tradeoffs\n- one\r\n')).toBe('- [ ] Answer\n\n  ## Tradeoffs\n  - one\n')
  })

  it('with no section picked, adds above the first section so it never joins the last one', () => {
    expect(addCapture('# Inbox\n\n- [ ] A\n\n## Research\n\n- [ ] B\n', 'C')).toBe('# Inbox\n\n- [ ] A\n- [ ] C\n\n## Research\n\n- [ ] B\n')
    expect(addCapture('# Inbox\n## Research\n', 'C')).toBe('# Inbox\n\n- [ ] C\n\n## Research\n')
  })

  it('keeps the note’s own line endings', () => {
    expect(addCapture('# Inbox\r\n\r\n- [ ] A\r\n', 'B')).toBe('# Inbox\r\n\r\n- [ ] A\r\n- [ ] B\r\n')
  })

  it('adds to the end of its section, before the next heading', () => {
    const note = '# Inbox\n\n## Research\n\n- [ ] A\n\n## Later\n\n- [ ] B\n'
    expect(addCapture(note, 'C', 'Research')).toBe('# Inbox\n\n## Research\n\n- [ ] A\n- [ ] C\n\n## Later\n\n- [ ] B\n')
  })

  it('never splits a code block or reads code as a heading', () => {
    const note = '## Research\n\n```sh\n# install\nnpm i\n```\n\nafter\n'
    expect(addCapture(note, 'NEW', 'Research')).toBe('## Research\n\n```sh\n# install\nnpm i\n```\n\nafter\n\n- [ ] NEW\n')
  })

  it('takes only a real section heading, not one indented under an earlier capture', () => {
    const note = '# Inbox\n\n- [ ] Answer\n  ## Research\n'
    expect(addCapture(note, 'B', 'Research')).toBe('# Inbox\n\n- [ ] Answer\n  ## Research\n\n## Research\n\n- [ ] B\n')
    expect(addSection(note, 'Research')).toBe('# Inbox\n\n- [ ] Answer\n  ## Research\n\n## Research\n')
  })

  it('puts a blank line under an empty section heading', () => {
    expect(addCapture('## Config\n', 'B', 'Config')).toBe('## Config\n\n- [ ] B\n')
  })
})

describe('sections', () => {
  it('reads "# Name" alone as a section switch, and "#" or "# Inbox" as none', () => {
    expect(sectionCommand('# Config  formats ')).toBe('Config formats')
    expect(sectionCommand('#')).toBeNull()
    expect(sectionCommand('# inbox')).toBeNull()
    expect(sectionCommand('## Not this')).toBeUndefined()
    expect(sectionCommand('# Two\nlines')).toBeUndefined()
  })

  it('adds a section once', () => {
    expect(addSection('# Inbox\n\n- [ ] A\n', 'Config')).toBe('# Inbox\n\n- [ ] A\n\n## Config\n')
    expect(addSection('## Config ##\n', 'config')).toBeNull()
  })

  it('reads the note lock', () => {
    expect(isLocked('---\nlocked: true\n---\n# Inbox\n')).toBe(true)
    expect(isLocked('# Inbox\nlocked: true\n')).toBe(false)
  })
})

describe('toAccelerator', () => {
  it('writes Hatch hotkeys for Electron', () => {
    expect(toAccelerator('Mod-Shift-Space')).toBe('CommandOrControl+Shift+Space')
    expect(toAccelerator(CAPTURE_HOTKEY)).toBe('Alt+Shift+Space')
    expect(toAccelerator('Ctrl-Alt-k')).toBe('Control+Alt+K')
    expect(toAccelerator('Mod-Alt-ArrowUp')).toBe('CommandOrControl+Alt+Up')
    expect(toAccelerator('Mod-Shift--')).toBe('CommandOrControl+Shift+-')
    expect(toAccelerator('Alt-F5')).toBe('Alt+F5')
  })

  it('refuses shortcuts other apps or typing need', () => {
    for (const k of ['Shift-a', 'a', 'Mod-c', 'Mod-q', 'Mod-Space', 'Alt-Tab', 'Mod-Shift-Tab', 'Mod-Shift-Enter', 'Mod-Hyper-a']) expect(toAccelerator(k), k).toBeNull()
    expect(toAccelerator(42)).toBeNull()
  })
})
