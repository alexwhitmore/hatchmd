// Tag colors. Every tag starts with a color picked from its name
// (autoTagColor). A person can pick one of the ten in TAG_COLORS instead, or
// the theme's own tag color ("default"), by right-clicking the tag anywhere
// or from the Tags panel. Choices are kept in the vault at .hatch/tags.json,
// so they travel with the notes.
//
// Showing it: anything that draws a tag carries data-tag="<tagKey(name)>" and
// data-tagc="<autoTagColor(key)>". One small stylesheet maps those to colors
// by overriding the tag tokens on that element. Nothing else needs to know.

import { autoTagColor, isTagColor, TAG_COLORS, tagPalette, type Theme } from '@hatch/theme'
import type { Vault } from '@hatch/vault'

export const TAGS_FILE = '.hatch/tags.json'

/** Tags are the same whatever their case or a leading # */
export const tagKey = (tag: string) => tag.trim().replace(/^#/, '').toLowerCase()

/** The choice that means "the theme's own tag color" */
export const DEFAULT_TAG_COLOR = 'default'

/** A color id from TAG_COLORS, or DEFAULT_TAG_COLOR */
const isTagChoice = (id: unknown): id is string => id === DEFAULT_TAG_COLOR || isTagColor(id)

/** The attributes for an element that draws a tag, so it takes the tag's color */
export const tagAttrs = (tag: string) => {
  const key = tagKey(tag)
  return { 'data-tag': key, 'data-tagc': autoTagColor(key) }
}

/** The color a tag shows: its picked one, else the one from its name. DEFAULT_TAG_COLOR for the theme's. */
export const tagColorOf = (colors: Record<string, string>, tag: string) => colors[tagKey(tag)] ?? autoTagColor(tagKey(tag))

export interface TagFile {
  /** tag (lowercase, no #) -> color id from TAG_COLORS, or DEFAULT_TAG_COLOR */
  colors: Record<string, string>
  /** Everything else in the file, kept as it was */
  rest: Record<string, unknown>
  /** Colors this version does not know (written by a newer one), kept as they were */
  unknown: Record<string, unknown>
}

export const emptyTagFile = (): TagFile => ({ colors: {}, rest: {}, unknown: {} })

/** Read .hatch/tags.json. Anything that is not understood is kept aside, never dropped. */
export function parseTagFile(text: string): TagFile {
  const out = emptyTagFile()
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return out
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out
  const { colors, ...rest } = data as Record<string, unknown>
  out.rest = rest
  if (colors && typeof colors === 'object' && !Array.isArray(colors)) {
    for (const [tag, color] of Object.entries(colors)) {
      const key = tagKey(tag)
      if (!key) continue
      if (isTagChoice(color)) out.colors[key] = color
      else out.unknown[tag] = color
    }
  }
  return out
}

export function serializeTagFile(file: TagFile): string {
  const colors: Record<string, unknown> = { ...file.unknown }
  for (const tag of Object.keys(file.colors).sort()) colors[tag] = file.colors[tag]
  return JSON.stringify({ ...file.rest, colors }, null, 2) + '\n'
}

/** A copy with one tag's color set, or cleared with null (back to the one from its name) */
export function withTagColor(file: TagFile, tag: string, color: string | null): TagFile {
  const key = tagKey(tag)
  const colors = { ...file.colors }
  const unknown = { ...file.unknown }
  if (!key) return file
  // A choice made here replaces one this version could not read
  for (const k of Object.keys(unknown)) if (tagKey(k) === key) delete unknown[k]
  if (color && isTagChoice(color)) colors[key] = color
  else delete colors[key]
  return { ...file, colors, unknown }
}

/**
 * A tag name as a CSS string, safe inside a stylesheet whatever it holds.
 * Letters, digits, - and _ stay as they are. Everything else (quotes,
 * backslashes, brackets, line breaks, "<") is written as a code point escape.
 */
export function cssString(value: string): string {
  let out = '"'
  for (const ch of value) {
    if (/^[\p{L}\p{N}_-]$/u.test(ch)) out += ch
    else out += `\\${ch.codePointAt(0)!.toString(16)} `
  }
  return out + '"'
}

/**
 * The stylesheet: the palette for this theme as custom properties, the color
 * each tag starts with, then one rule per tag someone picked a color for
 * (later in the sheet, so it wins). Everything that draws a tag writes data-tag=tagKey(name), so #Work and #work match alike (CSS's `i` flag only folds ASCII, so it can't do this for #Über).
 */
export function tagColorCss(colors: Record<string, string>, theme: Pick<Theme, 'appearance' | 'tokens'>, more = false): string {
  // More contrast (Settings > Appearance) reads every tag color at 7:1, like the rest of the text
  const palette = tagPalette(theme, more ? 7 : 4.5)
  const vars = TAG_COLORS.map((c) => `--h-tagc-${c.id}:${palette[c.id]!.text};--h-tagc-${c.id}-bg:${palette[c.id]!.bg}`)
  // Read at the root, before any tag overrides it, so "default" is the theme's own
  vars.push(`--h-tagc-${DEFAULT_TAG_COLOR}:var(--h-tag);--h-tagc-${DEFAULT_TAG_COLOR}-bg:var(--h-tag-bg)`)
  const paint = (id: string) => `{--h-tag:var(--h-tagc-${id});--h-tag-bg:var(--h-tagc-${id}-bg)}`
  const auto = TAG_COLORS.map((c) => `[data-tagc=${c.id}]${paint(c.id)}`)
  const rules = Object.keys(colors)
    .sort()
    .filter((tag) => isTagChoice(colors[tag]))
    .map((tag) => `[data-tag=${cssString(tagKey(tag))}]${paint(colors[tag]!)}`)
  return [`:root{${vars.join(';')}}`, ...auto, ...rules].join('\n') + '\n'
}

interface Host {
  state: { vault: Vault | null; theme: Theme }
  subscribe(fn: () => void): () => void
  notify(message: string, kind?: 'info' | 'error'): void
}

/** Holds the open vault's tag colors, saves them and keeps the stylesheet current */
export class TagColors {
  private file = emptyTagFile()
  private vault: Vault | null = null
  private theme: Theme | null = null
  private off: (() => void) | null = null
  private listeners = new Set<() => void>()
  private loading: Promise<void> = Promise.resolve()

  constructor(private host: Host) {
    // The store is still being built when this runs
    queueMicrotask(() => {
      host.subscribe(() => this.follow())
      this.follow()
    })
  }

  /** tag -> color id. A new object whenever it changes. */
  get colors(): Record<string, string> {
    return this.file.colors
  }
  colorOf(tag: string): string | null {
    return this.file.colors[tagKey(tag)] ?? null
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  /** Resolves once the open vault's colors have been read */
  ready(): Promise<void> {
    return this.loading
  }

  private follow() {
    const { vault, theme } = this.host.state
    if (theme !== this.theme) {
      this.theme = theme
      this.paint()
    }
    if (vault === this.vault) return
    this.vault = vault
    this.off?.()
    this.off = null
    this.file = emptyTagFile()
    this.changed()
    if (!vault) return
    void this.load(vault)
    // Sync or another app may have brought a newer file
    this.off = vault.on((e) => {
      if (e.type === 'reindexed') void this.load(vault)
    })
  }

  private load(vault: Vault): Promise<void> {
    this.loading = (async () => {
      const text = await vault.fs.readText(TAGS_FILE).catch(() => null)
      if (vault !== this.vault) return
      const next = text === null ? emptyTagFile() : parseTagFile(text)
      if (serializeTagFile(next) === serializeTagFile(this.file)) return
      this.file = next
      this.changed()
    })()
    return this.loading
  }

  /** Give a tag one of TAG_COLORS or DEFAULT_TAG_COLOR, or null for the color from its name */
  async set(tag: string, color: string | null) {
    const vault = this.vault
    if (!vault) return
    const next = withTagColor(this.file, tag, color)
    if (next === this.file) return
    this.file = next
    this.changed()
    try {
      await vault.fs.writeText(TAGS_FILE, serializeTagFile(next))
    } catch (e) {
      this.host.notify(`Couldn't save the tag color: ${e instanceof Error ? e.message : String(e)}`, 'error')
    }
  }

  private changed() {
    this.paint()
    for (const fn of this.listeners) fn()
  }

  private paint() {
    if (typeof document === 'undefined' || !this.theme) return
    let el = document.getElementById('h-tag-colors') as HTMLStyleElement | null
    if (!el) {
      el = document.createElement('style')
      el.id = 'h-tag-colors'
      document.head.append(el)
    }
    const css = tagColorCss(this.file.colors, this.theme, document.documentElement.dataset.contrast === 'more')
    if (el.textContent !== css) el.textContent = css
  }
}
