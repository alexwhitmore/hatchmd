import { parseYaml, stringifyYaml, type YamlValue } from '@hatch/yaml'
import type { FileRewriter } from '@hatch/vault'

/**
 * Collections name folders in their filters: `file.inFolder("Projects")`,
 * `file.folder == "Projects/Old"`. When a folder is renamed or moved those
 * strings follow it, so the collection keeps listing the same notes. This
 * reads the filters as text and changes only the folder strings, so nothing
 * else in a `.base` file or a ```base block is touched.
 */

type Moves = readonly (readonly [from: string, to: string])[]

const LIT = String.raw`(?<q>["'])((?:\\.|(?!\k<q>)[^\\])*)\k<q>`
const EQ = String.raw`(?:===|!==|==|!=)`
const IN_FOLDER = new RegExp(String.raw`(\binfolder\s*\(\s*)${LIT}`, 'gi')
const FOLDER_IS = new RegExp(String.raw`(\bfile\s*\.\s*folder\s*${EQ}\s*)${LIT}`, 'g')
const IS_FOLDER = new RegExp(String.raw`${LIT}(\s*${EQ}\s*file\s*\.\s*folder\b)`, 'g')

/** Where the folder a string names is after the moves, or null when it didn't move */
function moved(value: string, moves: Moves, loose: boolean): string | null {
  const core = value.replace(/^\/+|\/+$/g, '')
  const lead = value.slice(0, value.length - value.replace(/^\/+/, '').length)
  const trail = value.slice(value.replace(/\/+$/, '').length)
  const lower = (s: string) => (loose ? s.toLowerCase() : s)
  for (const [from, to] of moves) {
    // inFolder() ignores case and slashes at the ends. == does not
    if (!core || (!loose && core !== value)) continue
    if (lower(core) === lower(from) || lower(core).startsWith(`${lower(from)}/`)) return lead + to + core.slice(from.length) + trail
  }
  return null
}

const unescape = (s: string) => s.replace(/\\(.)/g, '$1')
const escape = (s: string, quote: string) => s.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`)

/** One filter or formula with the folder strings it names pointed at where the folders went */
export function moveFolderInExpr(expr: string, moves: Moves): string {
  const swap = (quote: string, raw: string, loose: boolean) => {
    const next = moved(unescape(raw), moves, loose)
    return next === null ? null : `${quote}${escape(next, quote)}${quote}`
  }
  return expr
    .replace(IN_FOLDER, (m, head: string, q: string, raw: string) => {
      const lit = swap(q, raw, true)
      return lit === null ? m : head + lit
    })
    .replace(FOLDER_IS, (m, head: string, q: string, raw: string) => {
      const lit = swap(q, raw, false)
      return lit === null ? m : head + lit
    })
    .replace(IS_FOLDER, (m, q: string, raw: string, tail: string) => {
      const lit = swap(q, raw, false)
      return lit === null ? m : lit + tail
    })
}

/** Every string in a parsed `.base`, rewritten. Returns a copy, and whether anything changed. */
function walk(v: YamlValue, moves: Moves, changes: [string, string][]): YamlValue {
  if (typeof v === 'string') {
    const next = moveFolderInExpr(v, moves)
    if (next !== v) changes.push([v, next])
    return next
  }
  if (Array.isArray(v)) return v.map((x) => walk(x, moves, changes))
  if (v && typeof v === 'object') {
    const out: { [key: string]: YamlValue } = {}
    for (const [k, x] of Object.entries(v)) Object.defineProperty(out, k, { value: walk(x, moves, changes), enumerable: true, writable: true, configurable: true })
    return out
  }
  return v
}

/**
 * The text of a `.base` file (or a ```base block) after the folders moved.
 * The same text when no filter names one, or when it isn't readable as a
 * collection. Only the folder strings change: comments, numbers and layout
 * stay as they were. When the strings can't be changed where they stand,
 * this throws rather than write the file out again.
 */
export function moveFolderRefs(src: string, moves: Moves): string {
  if (!moves.length || !/folder/i.test(src)) return src
  let data: YamlValue
  try {
    data = parseYaml(src)
  } catch {
    return src
  }
  const changes: [string, string][] = []
  const next = walk(data, moves, changes)
  if (!changes.length) return src
  const want = stringifyYaml(next)
  /** Does this text say what the data says? */
  const same = (text: string) => {
    try {
      return stringifyYaml(parseYaml(text)) === want
    } catch {
      return false
    }
  }
  // Patch the strings where they stand
  let patched = src
  const quoted = (t: string) => t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  for (const [a, b] of new Map(changes)) {
    patched = patched.split(a).join(b)
    if (quoted(a) !== a) patched = patched.split(quoted(a)).join(quoted(b))
  }
  if (same(patched)) return patched
  // A string written over several lines (`>-`) isn't found whole: change the folder names in the text itself
  const inText = moveFolderInExpr(src, moves)
  if (same(inText)) return inText
  throw new Error('The folder names in this collection could not be changed where they are written')
}

/** Apply `fn` to the text inside each ```base (or ~~~base) fence of a note, and nowhere else */
export function mapBaseBlocks(note: string, fn: (block: string) => string): string {
  const lines = note.split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const open = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/.exec(lines[i]!)
    if (!open) {
      out.push(lines[i++]!)
      continue
    }
    const [, , fence, lang] = open as unknown as [string, string, string, string]
    let end = i + 1
    const close = new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`)
    while (end < lines.length && !close.test(lines[end]!)) end++
    out.push(lines[i]!)
    const body = lines.slice(i + 1, end)
    if (lang.toLowerCase() === 'base' && body.length) out.push(...fn(body.join('\n')).split('\n'))
    else out.push(...body)
    if (end < lines.length) out.push(lines[end]!)
    i = end + 1
  }
  return out.join('\n')
}

/** The ```base blocks in a note, with their folder strings following the moves */
export const moveFolderRefsInNote = (note: string, moves: Moves): string => (moves.length ? mapBaseBlocks(note, (block) => moveFolderRefs(block, moves)) : note)

/**
 * For `moveWithLinks`: after a folder moves, collections that name it keep
 * listing the same notes. Reads every `.base` file, and the notes whose
 * text mentions the old folder.
 */
export const folderRefsRewriter: FileRewriter = {
  match(path, ctx) {
    if (!ctx.folders.length) return false
    if (path.endsWith('.base')) return true
    if (!/\.md$/i.test(path)) return false
    // The index holds the text of code blocks too, so a note that never says the folder is skipped unread
    const text = ctx.vault.get(path)?.text.toLowerCase()
    return !!text && ctx.folders.some(([from]) => text.includes(from.toLowerCase()))
  },
  /** Throws when a collection can't be changed in place, so the move lists it as not updated and the file stays as it was */
  rewrite(text, path, ctx) {
    return path.endsWith('.base') ? moveFolderRefs(text, ctx.folders) : moveFolderRefsInNote(text, ctx.folders)
  },
}
