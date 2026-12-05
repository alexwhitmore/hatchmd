import { autoTagColor, builtinThemes, contrast, hatchDark, hatchLight, TAG_COLORS, tagPalette } from '@hatch/theme'
import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { cssString, emptyTagFile, parseTagFile, serializeTagFile, tagAttrs, TagColors, tagColorCss, tagColorOf, tagKey, TAGS_FILE, withTagColor } from './tagColors.ts'

describe('tag palette', () => {
  it('offers ten colors, the eight from before among them', () => {
    expect(TAG_COLORS).toHaveLength(10)
    expect(new Set(TAG_COLORS.map((c) => c.id)).size).toBe(10)
    // tags.json keeps ids, so an id that goes away loses people's colors
    for (const id of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'pink', 'gray'])
      expect(
        TAG_COLORS.some((c) => c.id === id),
        id,
      ).toBe(true)
  })

  it('reads on its chip, the page and the sidebar in every built-in theme', () => {
    for (const theme of builtinThemes) {
      const palette = tagPalette(theme)
      for (const c of TAG_COLORS) {
        const { text, bg } = palette[c.id]!
        for (const under of [bg, theme.tokens.bg, theme.tokens.bgSubtle]) {
          expect(contrast(text, under), `${theme.id} ${c.id} on ${under}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('starts every tag with a color from its name, the same each time, never gray', () => {
    expect(autoTagColor('work')).toBe(autoTagColor('work'))
    expect(tagColorOf({}, '#Work')).toBe(autoTagColor('work'))
    expect(tagAttrs('#Work')).toEqual({ 'data-tag': 'work', 'data-tagc': autoTagColor('work') })
    const names = Array.from({ length: 400 }, (_, i) => `tag${i}`)
    const used = new Set(names.map((n) => autoTagColor(n)))
    expect(used.has('gray')).toBe(false)
    expect(used.size).toBe(TAG_COLORS.length - 1)
  })

  it('gives light and dark themes different shades', () => {
    expect(tagPalette(hatchLight).red!.text).not.toBe(tagPalette(hatchDark).red!.text)
  })
})

describe('tags.json', () => {
  it('round-trips colors, sorted, with lowercase keys', () => {
    let file = emptyTagFile()
    file = withTagColor(file, '#Work', 'red')
    file = withTagColor(file, 'book', 'teal')
    expect(file.colors).toEqual({ work: 'red', book: 'teal' })
    const text = serializeTagFile(file)
    expect(text).toBe('{\n  "colors": {\n    "book": "teal",\n    "work": "red"\n  }\n}\n')
    expect(parseTagFile(text).colors).toEqual({ book: 'teal', work: 'red' })
  })

  it('clears a color with null and ignores colors it does not offer', () => {
    let file = withTagColor(emptyTagFile(), 'work', 'red')
    expect(withTagColor(file, 'work', 'chartreuse').colors).toEqual({})
    file = withTagColor(file, 'WORK', null)
    expect(file.colors).toEqual({})
    expect(tagKey('  #Projects/Cabin ')).toBe('projects/cabin')
  })

  it('keeps what it does not understand', () => {
    const text = JSON.stringify({ version: 2, order: ['b', 'a'], colors: { Work: 'red', later: 'ultraviolet', odd: 7 } })
    const file = parseTagFile(text)
    expect(file.colors).toEqual({ work: 'red' })
    const back = JSON.parse(serializeTagFile(withTagColor(file, 'book', 'blue')))
    expect(back).toEqual({ version: 2, order: ['b', 'a'], colors: { later: 'ultraviolet', odd: 7, book: 'blue', work: 'red' } })
    // Picking a color here replaces the one this version could not read
    expect(JSON.parse(serializeTagFile(withTagColor(file, 'Later', 'green'))).colors).toEqual({ odd: 7, later: 'green', work: 'red' })
  })

  it('keeps Default as a choice of its own', () => {
    const file = withTagColor(emptyTagFile(), 'work', 'default')
    expect(file.colors).toEqual({ work: 'default' })
    expect(parseTagFile(serializeTagFile(file)).colors).toEqual({ work: 'default' })
    expect(tagColorOf(file.colors, '#Work')).toBe('default')
  })

  it('treats a broken or odd file as no colors', () => {
    for (const text of ['', 'not json', '[]', 'null', '{"colors": []}', '{"colors": "red"}']) expect(parseTagFile(text).colors).toEqual({})
  })
})

describe('tag color stylesheet', () => {
  it('writes the lowercase key, so non-ASCII capitals match without the i flag', () => {
    const css = tagColorCss({ Über: 'red' }, hatchLight)
    expect(css).toContain('[data-tag="über"]{')
    expect(css).not.toContain(' i]')
    expect(tagKey('Über')).toBe('über')
  })
  it('defines the palette and one rule per tag', () => {
    const css = tagColorCss({ work: 'red', book: 'teal' }, hatchLight)
    const palette = tagPalette(hatchLight)
    expect(css).toContain(`--h-tagc-red:${palette.red!.text};--h-tagc-red-bg:${palette.red!.bg}`)
    expect(css).toContain('[data-tag="work"]{--h-tag:var(--h-tagc-red);--h-tag-bg:var(--h-tagc-red-bg)}')
    expect(css).toContain('[data-tag="book"]{--h-tag:var(--h-tagc-teal);--h-tag-bg:var(--h-tagc-teal-bg)}')
    expect(css.split('\n').filter(Boolean)).toHaveLength(1 + TAG_COLORS.length + 2)
  })

  it('has only the palette and the starting colors when no tag has a color', () => {
    const lines = tagColorCss({}, hatchDark).trim().split('\n')
    expect(lines).toHaveLength(1 + TAG_COLORS.length)
    expect(lines).toContain('[data-tagc=green]{--h-tag:var(--h-tagc-green);--h-tag-bg:var(--h-tagc-green-bg)}')
  })

  it('puts picked colors after the starting ones, so they win', () => {
    const css = tagColorCss({ work: 'default' }, hatchLight)
    expect(css).toContain('--h-tagc-default:var(--h-tag);--h-tagc-default-bg:var(--h-tag-bg)')
    expect(css.indexOf('[data-tag="work"]{--h-tag:var(--h-tagc-default)')).toBeGreaterThan(css.lastIndexOf('[data-tagc='))
  })

  it('leaves out colors it does not offer', () => {
    expect(tagColorCss({ work: 'url(evil)' }, hatchLight)).not.toContain('evil')
  })

  it('escapes names so they cannot leave the selector', () => {
    expect(cssString('work')).toBe('"work"')
    expect(cssString('projects/cabin')).toBe('"projects\\2f cabin"')
    expect(cssString('日記-2')).toBe('"日記-2"')
    expect(cssString('a"b')).toBe('"a\\22 b"')
    expect(cssString('a\\b')).toBe('"a\\5c b"')
    expect(cssString('a\nb')).toBe('"a\\a b"')
    const evil = 'x"]{} body{display:none} </style><script>alert(1)</script> \\'
    const css = tagColorCss({ [evil]: 'red' }, hatchLight)
    const rule = css.split('\n').find((l) => l.startsWith('[data-tag='))!
    const inside = rule.slice('[data-tag='.length, rule.indexOf('"]{') + 1)
    // One quoted string: nothing but word characters, escapes and their spaces between the quotes
    expect(inside).toMatch(/^"(?:[\p{L}\p{N}_-]|\\[0-9a-f]+ )*"$/u)
    expect(rule).not.toMatch(/[<>]/)
    expect(rule.match(/[{}]/g)).toEqual(['{', '}'])
  })
})

describe('tag colors in a vault', () => {
  const host = (vault: Vault) => {
    const listeners = new Set<() => void>()
    const errors: string[] = []
    return {
      state: { vault: vault as Vault | null, theme: hatchLight },
      subscribe: (fn: () => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      notify: (m: string) => void errors.push(m),
      emit: () => listeners.forEach((fn) => fn()),
      errors,
    }
  }
  const settle = async (t: TagColors) => {
    await Promise.resolve()
    await t.ready()
  }

  it('saves to .hatch/tags.json and reads it back', async () => {
    const fs = new MemoryFileSystem({ 'a.md': '#work\n' })
    const h = host(await Vault.open(fs, 'V'))
    const tags = new TagColors(h)
    await settle(tags)
    expect(tags.colorOf('work')).toBeNull()
    let calls = 0
    tags.subscribe(() => calls++)
    await tags.set('Work', 'green')
    expect(calls).toBe(1)
    expect(tags.colorOf('#work')).toBe('green')
    expect(JSON.parse(await fs.readText(TAGS_FILE))).toEqual({ colors: { work: 'green' } })

    // Another session on the same vault
    const again = new TagColors(host(await Vault.open(fs, 'V')))
    await settle(again)
    expect(again.colors).toEqual({ work: 'green' })

    await tags.set('work', null)
    expect(JSON.parse(await fs.readText(TAGS_FILE))).toEqual({ colors: {} })
  })

  it('picks up a file that changed on disk and forgets colors when the vault changes', async () => {
    const fs = new MemoryFileSystem({ 'a.md': '#work\n' })
    const vault = await Vault.open(fs, 'V')
    const h = host(vault)
    const tags = new TagColors(h)
    await settle(tags)
    await fs.writeText(TAGS_FILE, '{"colors":{"work":"pink"}}')
    await fs.writeText('b.md', 'new')
    await vault.syncFromDisk()
    await tags.ready()
    expect(tags.colorOf('work')).toBe('pink')
    h.state.vault = await Vault.open(new MemoryFileSystem({}), 'Other')
    h.emit()
    expect(tags.colors).toEqual({})
  })
})
