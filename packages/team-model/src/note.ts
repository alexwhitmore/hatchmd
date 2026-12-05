import { type FrontmatterValue, setFrontmatterField, stringifyFrontmatter, type Frontmatter } from '@hatch/markdown'

/** A note split into its properties block (as written) and the Markdown after it */
export interface NoteParts {
  /** The `---` block exactly as written, or null when the note has none */
  raw: string | null
  body: string
}

const FRONTMATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

export function splitNote(text: string): NoteParts {
  const m = FRONTMATTER.exec(text)
  return m ? { raw: m[0], body: text.slice(m[0].length).replace(/^\r?\n/, '') } : { raw: null, body: text }
}

const joinNote = (raw: string | null, body: string) => (raw ? `${raw.endsWith('\n') ? raw : `${raw}\n`}\n${body}` : body)

export function noteText(props: Frontmatter, body: string): string {
  const kept = Object.fromEntries(Object.entries(props).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)))
  return Object.keys(kept).length ? joinNote(stringifyFrontmatter(kept), body) : body
}

/**
 * Change properties in place: every other line of the block stays as written,
 * so a person's or an agent's own fields and comments survive. Undefined removes.
 */
export function setProps(text: string, patch: Record<string, FrontmatterValue | undefined>): string {
  const { raw, body } = splitNote(text)
  let next: string | null = raw
  for (const [k, v] of Object.entries(patch)) next = setFrontmatterField(next, k, v === '' || v === null ? undefined : v)
  return joinNote(next, body)
}

export function setBody(text: string, body: string): string {
  return joinNote(splitNote(text).raw, body)
}

export const str = (v: FrontmatterValue | undefined): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)
export const list = (v: FrontmatterValue | undefined): string[] =>
  Array.isArray(v)
    ? v.flatMap((x) => (str(x) ? [str(x)!] : []))
    : typeof v === 'string' && v.trim()
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : []

/** The target of a `[[link]]` property, or the text itself */
export const linkTarget = (v: string) => /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(v.trim())?.[1]?.trim() ?? v.trim()

const sameTitle = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * A body that starts with a `# Heading` naming the note again (Obsidian notes,
 * agents and old files often do): `head` is that line and the blank lines
 * after it, `rest` is the text below. The app already shows the title above
 * the editor, so the heading is kept in the file but not shown twice.
 */
export function titleHeading(body: string, title: string): { head: string; rest: string } {
  const m = /^#[ \t]+(.+?)[ \t#]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/.exec(body)
  return m && sameTitle(m[1]!, title) ? { head: m[0], rest: body.slice(m[0].length) } : { head: '', rest: body }
}

/** A note renamed from `from` to `to`: a heading that named it by its old title takes the new one. Null when there's none */
export function retitle(text: string, from: string, to: string): string | null {
  const { raw, body } = splitNote(text)
  const { head, rest } = titleHeading(body, from)
  if (!head) return null
  const sep = head.replace(/^[^\n]*\n?/, '')
  return joinNote(raw, `# ${to}\n${sep}${rest}`)
}
