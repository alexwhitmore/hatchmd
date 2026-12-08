import { describe, expect, it } from 'vitest'
import { ASSISTANTS, assistantsFor, customAssistant, isAppLink, safeAppLink, sendPrompt } from './sendTo.ts'
import { PROMPT_APPS } from '@hatch/blocks'

const by = (id: string) => ASSISTANTS.find((a) => a.id === id)!
const note = { path: 'Meetings/Sam.md', title: 'Sam', text: '---\ntags: [x]\n---\n# Sam\n\nWe should ship the export first.' }

describe('send to AI', () => {
  it('an agent gets the path and where to write back, never the note text', () => {
    const p = sendPrompt(by('claude-code'), { ...note, selection: 'ship the export first' })
    expect(p.prompt).toContain('Meetings/Sam.md in this folder')
    expect(p.prompt).toContain('> ship the export first')
    expect(p.prompt).toContain('under a heading "From Claude Code"')
    expect(p.prompt).not.toContain('tags:')
  })

  it('a chat gets the note without its front matter, and the path for Hatch tools', () => {
    const p = sendPrompt(by('chatgpt'), note)
    expect(p.prompt).toContain('We should ship the export first.')
    expect(p.prompt).not.toContain('tags:')
    expect(p.prompt).toContain('append_to_note')
    expect(p.cut).toBe(false)
  })

  it('a long note is cut to fit the link, the ask and selection kept, and the whole prompt kept for the clipboard', () => {
    const long = { ...note, text: 'word '.repeat(5000), selection: 'the part', ask: 'Is this right?' }
    const p = sendPrompt(by('grok'), long)
    expect(p.cut).toBe(true)
    expect(p.prompt.length).toBeLessThanOrEqual(by('grok').maxPrompt)
    expect(p.prompt).toContain('Is this right?')
    expect(p.prompt).toContain('> the part')
    expect(p.prompt).toContain('on my clipboard')
    expect(p.full.length).toBeGreaterThan(20000)
  })

  it('builds the links each app documents', () => {
    expect(by('claude-code').link('hi there', '/Users/a/Vault')).toBe('claude-cli://open?cwd=%2FUsers%2Fa%2FVault&q=hi%20there')
    expect(by('codex').link('hi', '/v')).toBe('codex://new?prompt=hi&path=%2Fv')
    expect(by('cursor').link('a&b')).toBe('cursor://anysphere.cursor-deeplink/prompt?text=a%26b')
    expect(by('chatgpt').link('hi')).toBe('https://chatgpt.com/?prompt=hi')
    expect(by('gemini').link('hi')).toBeNull()
  })

  it('lists apps only where they can open', () => {
    expect(assistantsFor('mobile', 'ios').some((a) => a.app)).toBe(false)
    expect(assistantsFor('desktop', 'mac').map((a) => a.id)).toContain('claude-code')
    expect(assistantsFor('desktop', 'linux').map((a) => a.id)).not.toContain('claude-app')
  })

  it('takes only web links with {prompt} as a custom assistant', () => {
    expect(customAssistant('Mine', 'https://x.test/?q={prompt}')?.link('a b')).toBe('https://x.test/?q=a%20b')
    expect(customAssistant('', 'https://x.test/')).toBeNull()
    expect(customAssistant('', 'javascript:alert({prompt})')).toBeNull()
    expect(customAssistant('', 'file:///etc/{prompt}')).toBeNull()
    expect(customAssistant('', 'ms-msdt:/{prompt}')).toBeNull()
  })

  it('lets the desktop app open only the assistant links it knows', () => {
    const appLinks = ASSISTANTS.map((a) => a.link('hi', '/v')).filter((l): l is string => !!l && !l.startsWith('https:'))
    expect(appLinks.every((l) => isAppLink(l))).toBe(true)
    expect(appLinks).toHaveLength(4)
    expect(isAppLink('claude-cli://evil?q=1')).toBe(false)
    expect(isAppLink('file:///Applications/Calculator.app')).toBe(false)
    expect(isAppLink('claude://claude.ai/settings')).toBe(false)
    expect(isAppLink('codex://new/../x?prompt=1')).toBe(false)
    expect(isAppLink('cursor://user:pw@anysphere.cursor-deeplink/prompt?text=1')).toBe(false)
  })

  it('opens an app link only rebuilt from known, single parameters, in an open vault', () => {
    const vault = (f: string) => f === '/v'
    expect(safeAppLink('claude-cli://open?cwd=/v&q=hi', vault)).toBe('claude-cli://open?cwd=%2Fv&q=hi')
    expect(safeAppLink('claude-cli://open?cwd=/v&cwd=/etc&q=hi', vault)).toBeNull()
    expect(safeAppLink('claude-cli://open?repo=evil/x&q=hi', vault)).toBeNull()
    expect(safeAppLink('claude-cli://open?cwd=/etc&q=hi', vault)).toBeNull()
    expect(safeAppLink('codex://new?prompt=a%22b%09c', vault)).toBe('codex://new?prompt=a%22b%09c')
  })

  it('a long selection is cut before the ask and the line about leaving the note alone', () => {
    const p = sendPrompt(by('claude-code'), { ...note, selection: 'x '.repeat(10000), ask: 'What do you think?' })
    expect(p.prompt.length).toBeLessThanOrEqual(5000)
    expect(p.prompt).toContain('What do you think?')
    expect(p.prompt).toContain("Don't change the note unless I ask")
    const c = sendPrompt(by('chatgpt'), { ...note, selection: 'y '.repeat(10000), ask: 'Thoughts?' })
    expect(c.prompt).toContain('Thoughts?')
    expect(c.prompt).toContain('append_to_note')
  })

  it('fits links counted encoded, and never splits an emoji', () => {
    const cyr = sendPrompt(by('claude-app'), { ...note, text: 'Привет мир '.repeat(3000) })
    expect(encodeURIComponent(cyr.prompt).length).toBeLessThanOrEqual(15000)
    const emoji = sendPrompt(by('cursor'), { ...note, text: '😀'.repeat(5000) })
    expect(() => by('cursor').link(emoji.prompt)).not.toThrow()
    expect(by('cursor').link(emoji.prompt)!.length).toBeLessThanOrEqual(8000)
  })

  it('takes off only real front matter', () => {
    expect(sendPrompt(by('chatgpt'), { ...note, text: '---\n---\nbody one\n\n---\nbody two' }).prompt).toContain('body one')
    expect(sendPrompt(by('chatgpt'), { ...note, text: '---\nA rule first\n\n---\nmore' }).prompt).toContain('A rule first')
  })
})

describe('the prompt component on sites', () => {
  it('opens each app with the same link Send to AI uses', () => {
    for (const app of PROMPT_APPS) {
      const ours = by(app.id)
      expect(ours, app.id).toBeTruthy()
      expect(app.link('set it up'), app.id).toBe(ours.link('set it up'))
      expect(app.app, app.id).toBe(!!ours.app)
    }
  })
})
