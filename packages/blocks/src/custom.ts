import { resolveLang } from '@hatch/highlight'
import { parseYaml, YamlError, type YamlMap, type YamlValue } from '@hatch/yaml'
import { dayNumber, parseWith } from './check.ts'
import { DATE_PARTS, datePart, itemsPart, NUMBER_PARTS, numberPart } from './customParts.ts'
import { actionProblem, type DataProblem, type DataSpec, type DataValues, dataUrl, LIVE_CLOSE, liveOpen, readData } from './liveData.ts'
import { BLOCKS, type BlockDef, type KeySpec, type KeyType } from './defs.ts'
import { partProblem, type SitePart } from './siteParts.ts'
import { LIMITS, scopeCss, TemplateError } from './customCss.ts'
import { codeFrame, codeFrameText, errorLine, type FrameLine } from './codeFrame.ts'

/**
 * Components people make themselves. Each is one YAML file in the vault's
 * `.hatch/components/` folder: a name (the file name), its keys, an HTML
 * template and, if it wants, some CSS.
 *
 * Nothing in a component runs. The template is a small HTML subset with
 * `{{key}}` holes, `{{#each}}` and `{{#if}}`. It is checked when the file is
 * read: only listed tags and attributes, no event handlers, no scripts, no
 * styles in the markup. Values are always escaped, and links and pictures go
 * through the same checks as everywhere else. The CSS is scoped to the
 * component and may only use the theme's colors and fonts. A component's box
 * clips what it draws (`contain: paint`), so it can never cover the app or the
 * page around it.
 *
 * Two behaviors come from Hatch, never from the component. A button with
 * `data-hb-scroll="prev"` or `"next"` scrolls the component's `data-hb-track`
 * by one view, which is enough for carousels and works on published sites. A
 * button with `data-hb-check="done"` is a checkbox for a boolean key: in a
 * note, ticking it writes the new value into the block's text.
 * `data-hb-percent="{{n}}"` hands a number to CSS as --hb-percent, for bars.
 */

export { scopeCss, THEME_TOKENS } from './customCss.ts'
export { DATE_PARTS, ITEMS_PARTS, NUMBER_PARTS } from './customParts.ts'
export { addPictures, pictureSlot, setFlag } from './customEdit.ts'

/** Where components live in a vault */
export const COMPONENTS_DIR = '.hatch/components'

/** A component's file, like `.hatch/components/carousel.yaml`. Its name is the file name */
export const componentFile = (path: string): string | null => /^\.hatch\/components\/([^/]+)\.ya?ml$/.exec(path)?.[1] ?? null

// -- the template ------------------------------------------------------------------------

type Part = { lit: string } | { expr: string }
type TNode =
  | { t: 'text'; parts: Part[] }
  | { t: 'el'; tag: string; attrs: { name: string; parts: Part[] }[]; kids: TNode[] }
  | { t: 'each'; key: string; kids: TNode[] }
  | { t: 'if'; key: string; yes: TNode[]; no: TNode[] }

/** What a custom component carries beyond a plain BlockDef */
export interface CustomPart {
  /** The file it came from */
  file: string
  /** Why it can't be drawn, or null */
  error: string | null
  /** The checked template */
  template: TNode[]
  /** Its CSS, scoped to `.hb-x-<name>` */
  css: string
  /** The part of a published site it can stand in for (`part: toc`), from SITE_PARTS */
  part?: SitePart
  /** Where its live values come from (liveData.ts) */
  data?: DataSpec
  /** For live components: the file as written and whether a plugin brought it, so a site's worker can read it again */
  source?: { text: string; plugin: boolean }
  /** The plugin that brought it: its private sources and its actions without asking (data-sources.md) */
  owner?: string
}

/** Tags a template may use */
export const TEMPLATE_TAGS: ReadonlySet<string> = new Set(['a', 'article', 'aside', 'b', 'blockquote', 'br', 'button', 'code', 'div', 'em', 'figcaption', 'figure', 'footer', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'li', 'mark', 'nav', 'ol', 'p', 'section', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'ul'])
const VOID = new Set(['br', 'hr', 'img'])
/** Attributes a template may use, besides the aria ones */
export const TEMPLATE_ATTRS: ReadonlySet<string> = new Set(['class', 'id', 'role', 'title', 'alt', 'src', 'href', 'loading', 'width', 'height', 'tabindex', 'datetime', 'data-hb-scroll', 'data-hb-track', 'data-hb-check', 'data-hb-percent', 'data-hb-action'])
/** aria attributes a template may use */
export const TEMPLATE_ARIA: ReadonlySet<string> = new Set(['aria-label', 'aria-hidden', 'aria-live', 'aria-roledescription', 'aria-current', 'aria-controls', 'aria-labelledby', 'aria-describedby'])
/** Attributes that name other elements: their ids get the block's prefix, so two blocks never clash */
const IDREFS = new Set(['id', 'aria-controls', 'aria-labelledby', 'aria-describedby'])
const VARS = new Set(['@index', '@number', '@count', '@first', '@last', 'this'])

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    const l = e.toLowerCase()
    if (l.startsWith('#x')) return String.fromCodePoint(Math.min(0x10ffff, parseInt(l.slice(2), 16)))
    if (l.startsWith('#')) return String.fromCodePoint(Math.min(0x10ffff, Number(l.slice(1))))
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[l] ?? ''
  })

/** Split text into plain parts and {{holes}} */
function holes(text: string, line: () => number): Part[] {
  const out: Part[] = []
  let i = 0
  while (i < text.length) {
    const at = text.indexOf('{{', i)
    if (at < 0) {
      out.push({ lit: decode(text.slice(i)) })
      break
    }
    if (at > i) out.push({ lit: decode(text.slice(i, at)) })
    const end = text.indexOf('}}', at)
    if (end < 0) throw new TemplateError(`Line ${line()}: "{{" has no "}}"`)
    const expr = text.slice(at + 2, end).trim()
    if (/^[#/]|^else$/.test(expr)) throw new TemplateError(`Line ${line()}: {{${expr}}} can't go inside an attribute`)
    out.push({ expr })
    i = end + 2
  }
  return out
}

/**
 * Read a template into a tree, checking every tag, attribute and hole.
 * `scope` is what each {{name}} may refer to: the component's keys, then each item's keys inside {{#each}}.
 */
function compile(src: string, keys: KeySpec[], live = false): TNode[] {
  if (src.length > LIMITS.template) throw new TemplateError(`The template is too long (over ${LIMITS.template / 1000}k characters)`)
  let i = 0
  const line = () => src.slice(0, i).split('\n').length
  type Frame = { kind: 'root' | 'el' | 'each' | 'if'; tag?: string; kids: TNode[]; node?: TNode; scope: KeySpec[]; elsed?: boolean }
  const stack: Frame[] = [{ kind: 'root', kids: [], scope: keys }]
  const top = () => stack[stack.length - 1]!
  const push = (n: TNode) => top().kids.push(n)
  const scopes = () => stack.map((f) => f.scope)
  const inEach = () => stack.some((f) => f.kind === 'each')
  const known = (name: string) => {
    if (name === '@data') {
      if (!live) throw new TemplateError(`Line ${line()}: {{@data}} is for components with "data": it says whether their values have arrived`)
      return
    }
    if (VARS.has(name)) {
      if (!inEach()) throw new TemplateError(`Line ${line()}: {{${name}}} only works inside {{#each}}`)
      return
    }
    const [base, part] = name.split('.', 2) as [string, string | undefined]
    if (part !== undefined) {
      const k = spec(base)
      if (!k) throw new TemplateError(`Line ${line()}: "${base}" isn't one of this component's keys`)
      if (k.type === 'items') {
        const m = /^(\w+)(Count|Percent)$/.exec(part)
        const flags = (k.itemKeys ?? []).filter((x) => x.type === 'boolean').map((x) => x.name)
        if (part === 'count' || (m && flags.includes(m[1]!))) return
        throw new TemplateError(`Line ${line()}: "${name}": an items key has .count${flags.length ? `, ${flags.map((f) => `.${f}Count and .${f}Percent`).join(', ')}` : ', and .<flag>Count and .<flag>Percent for each boolean item key'}`)
      }
      if (k.type === 'enum') {
        if (part !== 'label') throw new TemplateError(`Line ${line()}: "${name}": an enum key has one part, .label`)
        return
      }
      if (k.type === 'number') {
        if (!NUMBER_PARTS.includes(part)) throw new TemplateError(`Line ${line()}: "${part}" isn't a part of a number. Use one of: ${NUMBER_PARTS.join(', ')}`)
        return
      }
      if (k.type !== 'date') throw new TemplateError(`Line ${line()}: "${name}": only date, number, items and enum keys have parts, like .daysLeft, .short, .count or .label`)
      if (!DATE_PARTS.includes(part)) throw new TemplateError(`Line ${line()}: "${part}" isn't a part of a date. Use one of: ${DATE_PARTS.join(', ')}`)
      return
    }
    if (!scopes().some((s) => s.some((k) => k.name === name))) throw new TemplateError(`Line ${line()}: "${name}" isn't one of this component's keys`)
  }
  const spec = (name: string) => {
    for (const s of scopes().toReversed()) {
      const k = s.find((x) => x.name === name)
      if (k) return k
    }
    return undefined
  }
  const checkParts = (parts: Part[]) => {
    for (const p of parts) if ('expr' in p) known(p.expr)
  }

  while (i < src.length) {
    if (stack.length > LIMITS.depth) throw new TemplateError(`Line ${line()}: the template nests too deeply`)
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4)
      if (end < 0) throw new TemplateError(`Line ${line()}: a comment has no "-->"`)
      i = end + 3
      continue
    }
    if (src.startsWith('{{', i)) {
      const end = src.indexOf('}}', i)
      if (end < 0) throw new TemplateError(`Line ${line()}: "{{" has no "}}"`)
      const expr = src.slice(i + 2, end).trim()
      const m = /^#(each|if|unless)\s+(\S+)$/.exec(expr)
      if (m) {
        const [, kind, key] = m as unknown as [string, 'each' | 'if' | 'unless', string]
        known(key)
        if (kind === 'each') {
          const k = spec(key)
          if (!k || (k.type !== 'items' && k.type !== 'list')) throw new TemplateError(`Line ${line()}: {{#each ${key}}} needs a key of type items or list`)
          const node: TNode = { t: 'each', key, kids: [] }
          push(node)
          stack.push({ kind: 'each', kids: node.kids, node, scope: k.itemKeys ?? [] })
        } else {
          const node: Extract<TNode, { t: 'if' }> = { t: 'if', key, yes: [], no: [] }
          push(node)
          // {{#unless x}} is {{#if x}} with the parts swapped
          stack.push({ kind: 'if', kids: kind === 'if' ? node.yes : node.no, node, scope: [], elsed: false })
        }
      } else if (expr === 'else') {
        const f = top()
        if (f.kind !== 'if' || f.elsed) throw new TemplateError(`Line ${line()}: {{else}} without {{#if}}`)
        const node = f.node as Extract<TNode, { t: 'if' }>
        f.elsed = true
        f.kids = f.kids === node.yes ? node.no : node.yes
      } else if (/^\/(each|if|unless)$/.test(expr)) {
        const f = top()
        const want = expr.slice(1)
        if (f.kind !== (want === 'unless' ? 'if' : want)) throw new TemplateError(`Line ${line()}: {{${expr}}} doesn't close anything${f.kind === 'el' ? ` (<${f.tag}> is still open)` : ''}`)
        stack.pop()
      } else {
        if (/^[#/]/.test(expr)) throw new TemplateError(`Line ${line()}: {{${expr}}} isn't something templates know. Use {{#each key}}, {{#if key}} or {{key}}`)
        known(expr)
        push({ t: 'text', parts: [{ expr }] })
      }
      i = end + 2
      continue
    }
    if (src.startsWith('</', i)) {
      const m = /^<\/([a-zA-Z][a-zA-Z0-9]*)\s*>/.exec(src.slice(i))
      if (!m) throw new TemplateError(`Line ${line()}: a closing tag isn't finished`)
      const tag = m[1]!.toLowerCase()
      const f = top()
      if (f.kind !== 'el' || f.tag !== tag) throw new TemplateError(`Line ${line()}: </${tag}> doesn't match ${f.kind === 'el' ? `<${f.tag}>` : f.kind === 'root' ? 'any open tag' : `the open {{#${f.kind}}}`}`)
      stack.pop()
      i += m[0].length
      continue
    }
    if (src[i] === '<') {
      const name = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(src.slice(i))
      if (!name) throw new TemplateError(`Line ${line()}: write a plain "<" as &lt;`)
      const tag = name[1]!.toLowerCase()
      if (!TEMPLATE_TAGS.has(tag)) throw new TemplateError(`Line ${line()}: <${tag}> isn't allowed in components${tag === 'script' ? '. Components never run code' : tag === 'style' ? '. Put CSS under "style:"' : ''}`)
      i += name[0].length
      const attrs: { name: string; parts: Part[] }[] = []
      for (;;) {
        const ws = /^\s*/.exec(src.slice(i))![0]
        i += ws.length
        if (src.startsWith('/>', i)) {
          i += 2
          break
        }
        if (src[i] === '>') {
          i++
          break
        }
        const a = /^([a-zA-Z][a-zA-Z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/.exec(src.slice(i))
        if (!a) throw new TemplateError(`Line ${line()}: <${tag}> isn't finished`)
        const an = a[1]!.toLowerCase()
        if (an.startsWith('on')) throw new TemplateError(`Line ${line()}: "${an}" isn't allowed. Components never run code`)
        if (an === 'style') throw new TemplateError(`Line ${line()}: "style" isn't allowed. Put CSS under "style:" with a class`)
        // Every button is type="button" already, so saying so is fine
        if (tag === 'button' && an === 'type' && /^(button|"button"|'button')$/.test(a[0].replace(/^type\s*=\s*/i, ''))) {
          i += a[0].length
          continue
        }
        if (!TEMPLATE_ATTRS.has(an) && !TEMPLATE_ARIA.has(an)) throw new TemplateError(`Line ${line()}: "${an}" isn't an attribute components can use`)
        const raw = a[2] ?? a[3] ?? a[4] ?? ''
        const parts = holes(raw, line)
        checkParts(parts)
        const literal = parts.every((p) => 'lit' in p)
        if (an === 'tabindex' && !(literal && (raw === '0' || raw === '-1'))) throw new TemplateError(`Line ${line()}: tabindex can only be 0 or -1`)
        if (an === 'data-hb-scroll' && !(literal && (raw === 'prev' || raw === 'next'))) throw new TemplateError(`Line ${line()}: data-hb-scroll is "prev" or "next"`)
        if (an === 'src' && tag !== 'img') throw new TemplateError(`Line ${line()}: only <img> takes src`)
        if (an === 'href' && tag !== 'a') throw new TemplateError(`Line ${line()}: only <a> takes href`)
        if (an === 'data-hb-check') {
          if (tag !== 'button') throw new TemplateError(`Line ${line()}: data-hb-check goes on a <button>`)
          if (!literal || spec(raw)?.type !== 'boolean' || 'from' in spec(raw)!) throw new TemplateError(`Line ${line()}: data-hb-check names a boolean key, like data-hb-check="done" (no {{ }})`)
          if (attrs.some((x) => x.name === 'role')) throw new TemplateError(`Line ${line()}: a data-hb-check button gets its role from Hatch, so leave role out`)
        }
        const act = an === 'data-hb-action' ? actionProblem(tag, raw, attrs.map((x) => x.name)) : an === 'title' && attrs.some((x) => x.name === 'data-hb-action') ? actionProblem(tag, 'x/y', ['title']) : null
        if (act) throw new TemplateError(`Line ${line()}: ${act}`)
        if (an === 'role' && attrs.some((x) => x.name === 'data-hb-check')) throw new TemplateError(`Line ${line()}: a data-hb-check button gets its role from Hatch, so leave role out`)
        if (an === 'data-hb-percent' && !(parts.length === 1 && 'expr' in parts[0]!)) throw new TemplateError(`Line ${line()}: data-hb-percent is one number, like data-hb-percent="{{progress}}"`)
        if (attrs.some((x) => x.name === an)) throw new TemplateError(`Line ${line()}: <${tag}> has "${an}" twice`)
        attrs.push({ name: an, parts })
        i += a[0].length
      }
      const node: TNode = { t: 'el', tag, attrs, kids: [] }
      push(node)
      if (!VOID.has(tag)) stack.push({ kind: 'el', tag, kids: node.kids, node, scope: [] })
      continue
    }
    // Plain text, up to the next tag or hole
    let end = src.length
    for (const s of ['<', '{{']) {
      const at = src.indexOf(s, i)
      if (at >= 0 && at < end) end = at
    }
    const text = src.slice(i, end)
    if (text.includes('}}')) throw new TemplateError(`Line ${line()}: "}}" without "{{"`)
    // Spaces between tags on one line matter. Line breaks and indents between them don't
    if (/\S/.test(text) || (text && !text.includes('\n'))) push({ t: 'text', parts: [{ lit: decode(text) }] })
    i = end
  }
  const open = top()
  if (open.kind === 'el') throw new TemplateError(`<${open.tag}> is never closed`)
  if (open.kind !== 'root') throw new TemplateError(`{{#${open.kind}}} is never closed`)
  return stack[0]!.kids
}

// -- reading a component file ----------------------------------------------------------

/** The types a component's keys can have */
export const KEY_TYPES: readonly KeyType[] = ['text', 'number', 'boolean', 'enum', 'list', 'link', 'image', 'date', 'items']
const isMap = (v: YamlValue | undefined): v is YamlMap => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: YamlValue | undefined, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '')
const scalar = (v: YamlValue | undefined) => (v === null || v === undefined || typeof v === 'object' ? undefined : String(v))

const FILE_FIELDS = ['title', 'description', 'icon', 'keywords', 'part', 'keys', 'data', 'example', 'template', 'style']
const KEY_FIELDS = ['type', 'doc', 'description', 'required', 'default', 'values', 'keys']
/** Whether a is b with one or two letters wrong, missing, extra or swapped */
function typo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 2) return false
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]! <= 2
}
/** Refuse fields Hatch doesn't read, so a typo never fails quietly */
function onlyFields(m: YamlMap, fields: readonly string[], where: string) {
  for (const f of Object.keys(m)) {
    if (fields.includes(f)) continue
    const near = fields.find((x) => typo(f.toLowerCase(), x))
    throw new TemplateError(`${where} has "${f}", which Hatch doesn't read.${near ? ` Did you mean "${near}"?` : ''} Use only: ${fields.join(', ')}`)
  }
}

/** Fence names that already mean something else: code languages and drawn blocks */
const takenName = (name: string) => resolveLang(name) !== null || ['mermaid', 'math', 'latex', 'tex', 'katex'].includes(name)

function readKeys(raw: YamlValue | undefined, where: string, nested: boolean): KeySpec[] {
  if (raw === undefined || raw === null) return []
  if (!isMap(raw)) throw new TemplateError(`"${where}" should list each key with its type, like "title: text"`)
  const names = Object.keys(raw)
  if (names.length > LIMITS.keys) throw new TemplateError(`"${where}" has more than ${LIMITS.keys} keys`)
  return names.map((name) => {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) throw new TemplateError(`The key "${name}" should be letters and numbers only`)
    const v = raw[name]
    const m: YamlMap = typeof v === 'string' ? { type: v } : isMap(v) ? v : {}
    onlyFields(m, KEY_FIELDS, `"${name}"`)
    const type = (text(m.type, 20) || 'text') as KeyType
    if (!KEY_TYPES.includes(type)) throw new TemplateError(`"${name}" has the type "${type}". Use one of: ${KEY_TYPES.join(', ')}`)
    if (type === 'items' && nested) throw new TemplateError(`"${name}": items can't hold more items`)
    const spec: KeySpec = { name, type, doc: text(m.doc, 200) || text(m.description, 200) }
    if (m.required === true) spec.required = true
    if (type === 'enum') {
      const values = Array.isArray(m.values) ? m.values.map((x) => scalar(x)).filter((x): x is string => !!x) : []
      if (!values.length) throw new TemplateError(`"${name}" is an enum: list its "values"`)
      const odd = values.find((x) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(x))
      if (odd !== undefined) throw new TemplateError(`"${name}": the value "${odd}" should be lowercase letters, numbers and dashes, so it can be a class`)
      spec.values = values
    }
    const def = scalar(m.default)
    if (def !== undefined) {
      const ok = type === 'boolean' ? typeof m.default === 'boolean' : type === 'number' ? typeof m.default === 'number' : type === 'enum' ? spec.values!.includes(def) : type === 'date' ? dayNumber(def) !== null : type !== 'items' && type !== 'list'
      if (!ok) throw new TemplateError(`"${name}" has the default ${JSON.stringify(def)}, which isn't ${type === 'boolean' ? 'true or false' : type === 'number' ? 'a number' : type === 'enum' ? `one of its values (${spec.values!.join(', ')})` : 'allowed: items and lists have no default'}`)
      spec.default = def
    }
    if (type === 'items') {
      spec.itemKeys = readKeys(m.keys, `${name}.keys`, true)
      if (!spec.itemKeys.length) throw new TemplateError(`"${name}" is a list of items: give each item's "keys"`)
    }
    return spec
  })
}

/** Options for reading a component file */
export interface ReadOptions {
  /** Names already taken by something else. Code languages ("js") and mermaid always are */
  reserved?(name: string): boolean
  /** A plugin's component: it may read data but never send a key */
  plugin?: boolean
}

/**
 * Read a component file. Always returns a definition when the name is usable,
 * so a broken component still claims its blocks and shows what's wrong.
 * Returns null when the file name can't be a component at all.
 */
export function readComponent(path: string, source: string, o: ReadOptions = {}): { def: BlockDef | null; error: string | null } {
  const name = componentFile(path)?.toLowerCase() ?? ''
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(name)) return { def: null, error: `${path}: the file name should be lowercase letters, numbers and dashes, like carousel.yaml` }
  if (BLOCKS.some((b) => b.name === name)) return { def: null, error: `${path}: "${name}" is a built-in component. Pick another name` }
  if (takenName(name) || o.reserved?.(name)) return { def: null, error: `${path}: "${name}" is already a code language. Pick another name` }
  const def: BlockDef & { custom: CustomPart } = {
    name,
    title: name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    doc: '',
    glyph: '◇',
    keywords: '',
    keys: [],
    example: '',
    custom: { file: path, error: null, template: [], css: '' },
  }
  try {
    let raw: YamlValue
    try {
      raw = parseYaml(source)
    } catch (e) {
      throw new TemplateError(e instanceof YamlError ? e.message : String(e))
    }
    if (!isMap(raw)) throw new TemplateError('Write the component as "key: value" lines')
    onlyFields(raw, FILE_FIELDS, 'The file')
    def.title = text(raw.title, 60) || def.title
    def.doc = text(raw.description, 200)
    // One character as people see it, even an emoji made of several
    def.glyph = [...new Intl.Segmenter().segment(text(raw.icon, 16))][0]?.segment ?? def.glyph
    def.keywords = text(raw.keywords, 200)
    def.keys = readKeys(raw.keys, 'keys', false)
    const bad = raw.part === undefined ? null : partProblem(raw.part, def.keys)
    if (bad) throw new TemplateError(bad)
    if (raw.part !== undefined) def.custom.part = raw.part as SitePart
    def.example = typeof raw.example === 'string' ? raw.example.slice(0, 4000) : ''
    if (def.example && !def.example.endsWith('\n')) def.example += '\n'
    if (typeof raw.template !== 'string' || !raw.template.trim()) throw new TemplateError('Add a "template:" with the HTML to show')
    if (raw.data !== undefined) {
      def.custom.data = readData(raw.data, def.keys, o.plugin)
      def.custom.source = { text: source, plugin: !!o.plugin }
    }
    def.custom.template = compile(raw.template, [...def.keys, ...(def.custom.data?.keys ?? [])], !!def.custom.data)
    def.custom.css = typeof raw.style === 'string' ? scopeCss(name, raw.style) : ''
    return { def, error: null }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    def.custom.error = msg
    return { def, error: `${path}: ${msg}` }
  }
}

// -- drawing -----------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Links may be web addresses, mail, relative paths or #fragments. Pictures may also be inline rasters */
export function safeComponentUrl(u: string, kind: 'href' | 'src'): boolean {
  const s = u.replace(/[\x00-\x20\x7f]+/g, '')
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s)
  if (!scheme) return !s.startsWith('//')
  const name = scheme[1]!.toLowerCase()
  if (name === 'http' || name === 'https') return true
  if (kind === 'href') return name === 'mailto' || name === 'tel'
  // The app's own blob: addresses for vault pictures come through asset(), which drawCustom trusts
  return name === 'data' && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(s)
}

/** What drawing needs from the host: links, pictures and a unique id */
export interface DrawContext {
  /** A link written in a value: its URL, or null */
  link(raw: string): string | null
  /** A picture written in a value (a vault path, [[name]] or web address): its URL, or null */
  asset(raw: string): string | null
  /** A unique prefix for ids in this block */
  id: string
  /** Today, for a date key's parts. Defaults to now */
  now?: Date
  /** #links point at the page's own headings (a site's On this page), not at ids in the block */
  pageAnchors?: boolean
  /** Values for a component's live data, by address: null when they failed, undefined when not there yet */
  data?(url: string, spec: DataSpec): DataValues | DataProblem | null | undefined
  /** Mark live blocks so a site's worker can draw them again with newer values (liveData.ts) */
  live?: boolean
  /** Buttons with data-hb-action run a plugin's action here (the app). Elsewhere they're drawn turned off, without the action */
  actions?: boolean
}

type Scope = { data: YamlMap; specs: KeySpec[]; item?: YamlValue; index?: number; count?: number; path: string }

/** Draw a custom component's template with a block's values. Every value is escaped */
export function drawCustom(def: BlockDef, data: YamlMap, ctx: DrawContext): string {
  const custom = def.custom
  if (!custom) return ''
  let size = 0
  const spec = custom.data
  const url = spec ? dataUrl(spec, data, def.keys) : null
  const answer = url && spec ? ctx.data?.(url, spec) : undefined
  const got = answer && 'values' in answer ? answer : undefined
  // What the worker needs to draw it again the same: the links this block resolved. A picture from the vault keeps it as built
  const links: Record<string, string> = {}
  let frozen = false
  // Addresses the host gave for pictures. They may use its own schemes (blob:
  // in the app, an export's placeholder), so <img src> takes them as they are
  const hosted = new Set<string>()
  const resolve = (spec: KeySpec | undefined, v: string) => {
    // Data values were checked when picked (web addresses only) and never resolve as vault paths
    if (spec && 'from' in spec) return v
    if (spec?.type === 'link') return (links[v] = ctx.link(v) ?? '')
    if (spec?.type === 'image') {
      const src = ctx.asset(v) ?? ''
      if (src) hosted.add(src)
      if (src && !/^https?:/i.test(src)) frozen = true
      return src
    }
    return v
  }
  const lookup = (scopes: Scope[], name: string): { value: YamlValue | undefined; spec: KeySpec | undefined } => {
    const inner = scopes.findLast((s) => s.index !== undefined)
    if (name === 'this') return { value: inner?.item, spec: undefined }
    if (name === '@data') return { value: !!got, spec: undefined }
    if (name === '@index') return { value: inner?.index ?? 0, spec: undefined }
    if (name === '@number') return { value: (inner?.index ?? 0) + 1, spec: undefined }
    if (name === '@count') return { value: inner?.count ?? 0, spec: undefined }
    if (name === '@first') return { value: inner?.index === 0, spec: undefined }
    if (name === '@last') return { value: inner ? inner.index === (inner.count ?? 0) - 1 : false, spec: undefined }
    const dot = name.indexOf('.')
    if (dot > 0) {
      const { value, spec } = lookup(scopes, name.slice(0, dot))
      const part = name.slice(dot + 1)
      if (Array.isArray(value)) return { value: itemsPart(value, part, spec), spec: undefined }
      if (typeof value === 'number') return { value: numberPart(value, part), spec: undefined }
      // An enum's value read as words: on-track is "On track"
      if (spec?.type === 'enum') return { value: part === 'label' && typeof value === 'string' && value ? value[0]!.toUpperCase() + value.slice(1).replace(/-/g, ' ') : undefined, spec: undefined }
      return { value: typeof value === 'string' ? datePart(value, part, ctx.now ?? new Date()) : undefined, spec: undefined }
    }
    for (const s of scopes.toReversed()) {
      const spec = s.specs.find((k) => k.name === name)
      if (!spec) continue
      const v = s.data[name]
      if (v !== undefined && v !== null && v !== '') return { value: v, spec }
      const d = spec.default
      return { value: d === undefined ? v : spec.type === 'boolean' ? d === 'true' : spec.type === 'number' ? Number(d) : d, spec }
    }
    return { value: undefined, spec: undefined }
  }
  const show = (scopes: Scope[], name: string) => {
    const { value, spec } = lookup(scopes, name)
    if (value === undefined || value === null) return ''
    if (Array.isArray(value)) return value.map((x) => (typeof x === 'object' ? '' : String(x))).join(', ')
    if (typeof value === 'object') return ''
    return resolve(spec, String(value))
  }
  const truthy = (v: YamlValue | undefined) => !(v === undefined || v === null || v === false || v === '' || v === 0 || (Array.isArray(v) && !v.length))
  const fill = (scopes: Scope[], parts: Part[]) => parts.map((p) => ('lit' in p ? p.lit : show(scopes, p.expr))).join('')

  // What Hatch adds for its two value behaviors: a checkbox for a boolean key, and a percent for CSS
  const hatchAttrs = (n: Extract<TNode, { t: 'el' }>, scopes: Scope[]): string => {
    let out = ''
    const check = n.attrs.find((a) => a.name === 'data-hb-check')
    if (check) {
      const key = fill(scopes, check.parts)
      const at = scopes.findLast((s) => s.specs.some((k) => k.name === key))
      if (!n.attrs.some((a) => a.name === 'class')) out += ' class="h-checkbox"'
      out += ` role="checkbox" aria-checked="${truthy(lookup(scopes, key).value)}" data-hb-at="${esc(`${at?.path ?? ''}${key}`)}"`
    }
    const action = n.attrs.find((a) => a.name === 'data-hb-action')
    if (action) {
      // Values go in the query percent-encoded, so one can't add a parameter or name another action
      const v = action.parts.map((p) => ('lit' in p ? p.lit : encodeURIComponent(String(show(scopes, p.expr))))).join('')
      out += ctx.actions ? ` data-hb-action="${esc(v)}"` : ' aria-disabled="true" data-tip="This button works in the Hatch app"'
    }
    const percent = n.attrs.find((a) => a.name === 'data-hb-percent')
    if (percent) {
      const v = Math.round(Math.min(100, Math.max(0, Number(fill(scopes, percent.parts)) || 0)))
      out += ` style="--hb-percent: ${v}%"`
      if (!n.attrs.some((a) => a.name === 'role')) out += ` role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${v}"`
    }
    return out
  }
  const walk = (nodes: TNode[], scopes: Scope[]): string =>
    nodes
      .map((n): string => {
        if (size > LIMITS.output) return ''
        let out = ''
        switch (n.t) {
          case 'text':
            out = esc(fill(scopes, n.parts))
            break
          case 'if':
            out = walk(truthy(lookup(scopes, n.key).value) ? n.yes : n.no, scopes)
            break
          case 'each': {
            const { value, spec } = lookup(scopes, n.key)
            const list = (Array.isArray(value) ? value : []).slice(0, LIMITS.items)
            out = list
              .map((item, index) => {
                const data = isMap(item) ? item : {}
                const path = `${scopes.at(-1)!.path}${n.key}.${index}.`
                return walk(n.kids, [...scopes, { data, specs: spec?.itemKeys ?? [], item: isMap(item) ? null : item, index, count: list.length, path }])
              })
              .join('')
            break
          }
          case 'el': {
            // A checkbox wears the one checkbox look Hatch has (.h-checkbox)
            const checkbox = n.attrs.some((a) => a.name === 'data-hb-check')
            const attrs = n.attrs
              .map(({ name, parts }) => {
                if (name === 'data-hb-action') return ''
                let v = fill(scopes, parts)
                if (IDREFS.has(name)) v = v.split(/\s+/).filter((t) => /^[\w-]+$/.test(t)).map((t) => `${ctx.id}-${t}`).join(' ')
                else if (name === 'class') v = [...v.split(/\s+/).filter((t) => /^[\w-]+$/.test(t)), ...(checkbox ? ['h-checkbox'] : [])].join(' ')
                else if (name === 'href') {
                  if (v.startsWith('#')) v = ctx.pageAnchors ? (/^#[^\s\x00-\x1f"'<>]+$/.test(v) ? v : '') : /^#[\w-]+$/.test(v) ? `#${ctx.id}-${v.slice(1)}` : ''
                  else if (!safeComponentUrl(v, 'href')) v = ''
                  if (!v) return ''
                } else if (name === 'src') {
                  if (!v || (!hosted.has(v) && !safeComponentUrl(v, 'src'))) return ''
                } else if ((name === 'width' || name === 'height') && !/^\d{1,4}$/.test(v)) return ''
                else if (name === 'loading' && v !== 'lazy' && v !== 'eager') return ''
                if ((name === 'id' || name === 'class') && !v) return ''
                return ` ${name}="${esc(v)}"`
              })
              .join('')
            let extra = n.tag === 'button' ? ' type="button"' : n.tag === 'a' && /href="https?:/i.test(attrs) ? ' rel="noopener noreferrer"' : ''
            extra += hatchAttrs(n, scopes)
            out = VOID.has(n.tag) ? `<${n.tag}${extra}${attrs}>` : `<${n.tag}${extra}${attrs}>${walk(n.kids, scopes)}</${n.tag}>`
            break
          }
        }
        size += out.length
        return out
      })
      .join('')

  // A block can't set its data keys: they come from the source only
  const root: YamlMap = { ...data }
  for (const k of spec?.keys ?? []) delete root[k.name]
  const html = `<div class="hb-custom hb-x-${def.name}" data-hb-custom="${esc(def.name)}">${walk(custom.template, [{ data: { ...root, ...got?.values }, specs: [...def.keys, ...(spec?.keys ?? [])], path: '' }])}</div>`
  const problem = answer && 'problem' in answer ? `<p class="hb-live-problem" role="note">${esc(answer.problem)}</p>` : ''
  // A plugin's source is read only in the app, so its blocks never get a mark for a site's worker
  if (!ctx.live || !url || frozen || spec?.source) return html + problem
  // Only the values the template or address reads go in the mark: the rest of the block stays out of the page
  const used = namesUsed(custom.template)
  for (const [, n] of spec!.url.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) used.add(n!)
  const v = Object.fromEntries(Object.entries(data).filter(([k]) => used.has(k) && def.keys.some((x) => x.name === k)))
  return liveOpen({ c: def.name, v, id: ctx.id, l: links, t: got?.at ?? 0 }) + html + LIVE_CLOSE
}

/** The custom part of a block definition, when it is one of the vault's own */
export const customPart = (def: BlockDef | undefined): CustomPart | undefined => def?.custom

/** Every {{name}} a template reads, at any depth */
function namesUsed(nodes: TNode[], into = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.t === 'text') for (const p of n.parts) if ('expr' in p) into.add(p.expr.split('.')[0]!)
    if (n.t === 'el') {
      for (const a of n.attrs) for (const p of a.parts) if ('expr' in p) into.add(p.expr.split('.')[0]!)
      // A checkbox names its key without braces
      for (const a of n.attrs) if (a.name === 'data-hb-check') for (const p of a.parts) if ('lit' in p) into.add(p.lit)
      namesUsed(n.kids, into)
    }
    if (n.t === 'each') {
      into.add(n.key)
      namesUsed(n.kids, into)
    }
    if (n.t === 'if') {
      into.add(n.key.split('.')[0]!)
      namesUsed(n.yes, into)
      namesUsed(n.no, into)
    }
  }
  return into
}

/**
 * Everything wrong with a component file, the way the app will see it: the
 * file itself, then its example (which the / menu inserts) checked and drawn
 * against its own keys. For the chat and the MCP server, which write
 * components, and for Settings. An empty list means it's ready.
 */
export function checkComponent(path: string, source: string, o: ReadOptions = {}): { def: BlockDef | null; errors: string[]; warnings: string[] } {
  const { def, error } = readComponent(path, source, o)
  if (error || !def) {
    // The bad line and its neighbours, so whoever fixes it sees the spot
    const line = error ? errorLine(source, error.replace(`${path}: `, '')) : null
    return { def, errors: [(error ?? 'This file is not a component') + (line ? `\n${codeFrameText(codeFrame(source, line))}` : '')], warnings: [] }
  }
  const errors: string[] = []
  const warnings: string[] = []
  if (!def.example.trim()) errors.push('Add an "example:" with the block text the / menu inserts, using every key')
  else {
    const p = parseWith(def, def.example)
    for (const d of p.diagnostics) (d.severity === 'error' ? errors : warnings).push(`example line ${d.line + 1}: ${d.message}`)
    if (!p.diagnostics.some((d) => d.severity === 'error')) {
      const html = drawCustom(def, p.data, { id: 'check', link: (raw) => raw || null, asset: (raw) => raw || null })
      if (!/<[a-z]/.test(html.replace(/^<div class="hb-custom[^>]*>/, ''))) errors.push('The example draws nothing. Check that the template shows its keys')
    }
  }
  if (!def.doc) warnings.push('Add a "description:", one line on what it is for. The / menu shows it')
  const used = namesUsed(customPart(def)!.template)
  // A key that only fills the data address is used too
  for (const [, n] of (customPart(def)!.data?.url ?? '').matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) used.add(n!)
  for (const k of def.keys) {
    if (!used.has(k.name)) warnings.push(`The key "${k.name}" isn't used in the template`)
    for (const i of k.itemKeys ?? []) if (!used.has(i.name)) warnings.push(`The key "${k.name}.${i.name}" isn't used in the template`)
  }
  warnings.push(...designProblems(customPart(def)!))
  return { def, errors, warnings }
}

/** Where a component falls short of Hatch's look or of people using a keyboard or screen reader */
function designProblems(c: CustomPart): string[] {
  const out = new Set<string>()
  const hasText = (nodes: TNode[]): boolean => nodes.some((n) => (n.t === 'text' ? n.parts.some((p) => 'expr' in p || p.lit.trim()) : n.t === 'el' ? hasText(n.kids) : n.t === 'each' ? hasText(n.kids) : hasText(n.yes) || hasText(n.no)))
  const walk = (nodes: TNode[]) => {
    for (const n of nodes) {
      if (n.t === 'el') {
        const has = (a: string) => n.attrs.some((x) => x.name === a)
        if (n.tag === 'img' && !has('alt')) out.add('Every <img> needs alt="{{key}}" (or alt="" when it is only decoration)')
        if (n.tag === 'button' && !has('aria-label') && !hasText(n.kids)) out.add('A <button> with no text needs an aria-label, like aria-label="Next"')
        walk(n.kids)
      } else if (n.t === 'text' && n.parts.some((p) => 'lit' in p && /[☐☑☒✓✔✗✘]/.test(p.lit))) out.add('Draw a checkbox as <button data-hb-check="done" aria-label="..."></button>, not with ☐ ✓ characters: it then looks like Hatch\'s and ticks')
      else if (n.t === 'each') walk(n.kids)
      else if (n.t === 'if') {
        walk(n.yes)
        walk(n.no)
      }
    }
  }
  walk(c.template)
  // Fills that vanish: a --h-bg-subtle or --h-surface-hover box on a --h-surface one
  const fills = [...c.css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, sel]) => !/:hover|:focus|:active/.test(sel!)).map(([, , body]) => /background(?:-color)?:\s*var\((--h-[a-z-]+)\)/.exec(body!)?.[1])
  if (fills.includes('--h-surface') && fills.some((f) => f === '--h-bg-subtle' || f === '--h-surface-hover')) out.add('A --h-bg-subtle or --h-surface-hover fill inside a --h-surface box is nearly invisible. Use --h-bg with a --h-border-strong border, or --h-surface-active')
  for (const [, v] of c.css.matchAll(/font-weight:\s*([^;}]+)/g)) if (!/^(400|500|normal|inherit|var\(--h-weight-(regular|medium)\))$/.test(v!.trim())) out.add(`font-weight is ${v!.trim()}: use 400 or 500 only`)
  for (const [, v] of c.css.matchAll(/(?:transition|animation)(?:-duration)?:\s*([^;}]+)/g)) {
    for (const [, n, unit] of v!.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) if (Number(n) * (unit === 's' ? 1000 : 1) > 300) out.add('Transitions are 300ms at most: use var(--h-dur-1)')
  }
  return [...out]
}

/** At most this many components per vault. Files past it are listed with a problem */
export const MAX_COMPONENTS = 50

/** One component file, read: its definition (null when the name can't be one) and what's wrong */
export interface ReadComponent {
  /** Its file, like `.hatch/components/carousel.yaml` */
  file: string
  def: BlockDef | null
  error: string | null
  /** The lines around where the error is, when it points at one */
  frame?: FrameLine[]
}

/**
 * Read a vault's component files (already loaded as text), in name order.
 * Doesn't install them: pass the definitions to `setCustomBlocks` once you know
 * the vault they came from is still the one open.
 */
export function readComponents(files: { path: string; text: string | null }[], o: ReadOptions = {}): ReadComponent[] {
  return files
    .filter((f) => componentFile(f.path) !== null)
    .toSorted((a, b) => a.path.localeCompare(b.path))
    .map((f, i): ReadComponent => {
      if (i >= MAX_COMPONENTS) return { file: f.path, def: null, error: `${f.path}: a vault can have up to ${MAX_COMPONENTS} components, so this one is left out` }
      if (f.text === null) return { file: f.path, def: null, error: `${f.path}: could not be read` }
      const read = readComponent(f.path, f.text, o)
      const line = read.error ? errorLine(f.text, read.error.replace(`${f.path}: `, '')) : null
      return { file: f.path, ...read, ...(line ? { frame: codeFrame(f.text, line) } : {}) }
    })
}

/** Components from plugins as component files, leaving out any name the vault's own files use */
export function pluginComponents(components: readonly { name: string; source: string }[] = [], files: readonly { path: string }[]): { path: string; text: string }[] {
  // Component names are read lowercase, so Author-Card.yaml takes author-card
  const taken = new Set(files.map((f) => componentFile(f.path)?.toLowerCase()))
  const out: { path: string; text: string }[] = []
  for (const c of components) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(c.name) || taken.has(c.name)) continue
    taken.add(c.name)
    out.push({ path: `${COMPONENTS_DIR}/${c.name}.yaml`, text: c.source })
  }
  return out
}

/**
 * The definitions to install: the vault's own components first, then those plugins bring,
 * read separately so plugins never push the vault's own past the limit. The vault's own wins
 * on a name both use. The app and the site builder both use this, so they can't drift apart
 */
export function withPluginComponents(own: readonly ReadComponent[], fromPlugins: readonly { name: string; source: string; pluginId?: string }[] = [], o: ReadOptions = {}): BlockDef[] {
  const extra = readComponents(
    pluginComponents(
      fromPlugins,
      own.map((c) => ({ path: c.file })),
    ),
    { ...o, plugin: true },
  )
  // A plugin's own components may read its private sources (data.source): the rest of the vault can't
  for (const c of extra) {
    const owner = fromPlugins.find((p) => p.name === c.def?.name)?.pluginId
    if (!owner || !c.def?.custom) continue
    c.def.custom.owner = owner
    if (c.def.custom.data) c.def.custom.data.owner = owner
  }
  return [...own, ...extra].flatMap((c) => (c.def ? [c.def] : []))
}
