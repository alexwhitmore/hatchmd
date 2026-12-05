// Fumadocs builds its prop tables from TypeScript at build time (<auto-type-table path="props.ts" name="Options" />),
// so the MDX holds only the tag. When the site's own fumadocs-typescript is installed, a migration asks it for the
// same tables and writes them into the page as Markdown before the import reads it. Node only: it runs the site's code.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

interface Entry {
  name: string
  description: string
  type: string
  simplifiedType?: string
  tags: { name: string; text: string }[]
  required: boolean
  deprecated?: boolean
}
interface Generator {
  generateTypeTable(props: { path?: string; name?: string; type?: string }, options?: { basePath?: string }): Promise<{ name: string; entries: Entry[] }[]>
}

const ENTITY: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' }
const decode = (s: string) =>
  s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e: string) =>
    e[0] === '#' ? String.fromCodePoint(Number.parseInt(e.slice(e[1] === 'x' || e[1] === 'X' ? 2 : 1), e[1] === 'x' || e[1] === 'X' ? 16 : 10)) : (ENTITY[e] ?? all),
  )

/** The tag's attributes: path="", name="", type="" or type={`...`}, and cwd. Null when it isn't one whole tag */
function readTag(text: string, at: number): { end: number; attrs: Record<string, string | true> } | null {
  const open = /<(?:auto-type-table|AutoTypeTable)\b/y
  open.lastIndex = at
  if (!open.test(text)) return null
  const attr = /\s+([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|\{`([\s\S]*?)`\}|\{"([^"]*)"\}|\{'([^']*)'\}))?/y
  const attrs: Record<string, string | true> = {}
  let i = open.lastIndex
  for (;;) {
    attr.lastIndex = i
    const m = attr.exec(text)
    if (!m) break
    attrs[m[1]!] = m.slice(2).find((v) => v !== undefined) ?? true
    i = attr.lastIndex
  }
  const close = /\s*\/>/y
  close.lastIndex = i
  return close.test(text) ? { end: close.lastIndex, attrs } : null
}

const cell = (s: string) =>
  s
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
const code = (s: string) => (s.includes('`') ? `\`\` ${cell(s)} \`\`` : `\`${cell(s)}\``)

/** A prop table like the site shows: the prop (? when optional), its type, and what it does with its default */
export function typeTableMarkdown(entries: Entry[]): string {
  const rows = entries.map((e) => {
    const def = e.tags.find((t) => t.name === 'default' || t.name === 'defaultValue')?.text.trim()
    let text = cell(e.description.replace(/\{@link ([^}]*)\}/g, '$1'))
    if (def) text += `${text ? (/[.!?:]$/.test(text) ? ' ' : '. ') : ''}Default: ${code(def.replace(/^`+|`+$/g, ''))}`
    if (e.deprecated) text = `**Deprecated.**${text ? ` ${text}` : ''}`
    // The whole type reads best, like `boolean` rather than `union`, until it's too long for a column
    const full = e.required ? e.type : e.type.replace(/ \| undefined$/, '')
    const type = full.length <= 48 || !e.simplifiedType ? full : e.simplifiedType
    return `| ${code(`${e.name}${e.required ? '' : '?'}`)} | ${code(type)} | ${text} |`
  })
  return rows.length ? `| Prop | Type | Description |\n| --- | --- | --- |\n${rows.join('\n')}` : ''
}

/** The entry file of fumadocs-typescript as Node finds it from a folder. It's ESM only, so require.resolve can't */
function findPackage(dir: string): string | null {
  for (let d = dir; ; d = dirname(d)) {
    const pkg = join(d, 'node_modules', 'fumadocs-typescript')
    if (existsSync(join(pkg, 'package.json'))) {
      try {
        const json = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as { main?: string; exports?: unknown }
        let e = typeof json.exports === 'object' && json.exports && '.' in json.exports ? (json.exports as Record<string, unknown>)['.'] : json.exports
        while (e && typeof e === 'object') e = (e as Record<string, unknown>).import ?? (e as Record<string, unknown>).default
        const entry = typeof e === 'string' ? e : json.main
        return entry ? join(pkg, entry) : null
      } catch {
        return null
      }
    }
    if (dirname(d) === d) return null
  }
}

/** The folder of the nearest package.json at or above a folder: the docs app, which `cwd` paths start from */
function appRoot(dir: string, stop: string): string {
  for (let d = dir; d.startsWith(stop); d = dirname(d)) if (existsSync(join(d, 'package.json'))) return d
  return stop
}

/**
 * Fills each <auto-type-table> in the site's MDX with its prop table, using the fumadocs-typescript the site has
 * installed. A table that can't be made stays a tag, which the import leaves out and lists in its report. Gives back how many
 * tables were filled and how many couldn't be
 */
export async function fillTypeTables(root: string, files: { path: string; data: Uint8Array }[]): Promise<{ filled: number; failed: number }> {
  const dec = new TextDecoder()
  const enc = new TextEncoder()
  const generators = new Map<string, Promise<Generator | null>>()
  const generatorFor = (dir: string): Promise<Generator | null> => {
    const resolved = findPackage(dir)
    if (!resolved) return Promise.resolve(null)
    const app = appRoot(dir, root)
    const key = `${resolved}\n${app}`
    if (!generators.has(key)) {
      const tsconfigPath = existsSync(join(app, 'tsconfig.json')) ? join(app, 'tsconfig.json') : undefined
      generators.set(
        key,
        import(pathToFileURL(resolved).href).then(
          (m: { createGenerator?: (o?: { tsconfigPath?: string }) => Generator }) => m.createGenerator?.({ tsconfigPath }) ?? null,
          () => null,
        ),
      )
    }
    return generators.get(key)!
  }
  let filled = 0
  let failed = 0
  for (const f of files) {
    if (!/\.mdx?$/.test(f.path)) continue
    const text = dec.decode(f.data)
    if (!/^[ \t]*<(?:auto-type-table|AutoTypeTable)\b/m.test(text)) continue
    const dir = join(root, dirname(f.path))
    const gen = await generatorFor(dir)
    // Tags at the start of a line outside code blocks: one shown as an example in code stays as it is
    let out = ''
    let fence = ''
    let i = 0
    while (i < text.length) {
      const nl = text.indexOf('\n', i)
      const lineEnd = nl < 0 ? text.length : nl + 1
      const line = text.slice(i, lineEnd)
      const f2 = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
      if (f2 && (!fence || (f2[0] === fence[0] && f2.length >= fence.length && !line.trim().slice(f2.length)))) fence = fence ? '' : f2
      const indent = /^[ \t]*/.exec(line)![0]
      const tag = fence ? null : readTag(text, i + indent.length)
      if (!tag) {
        out += line
        i = lineEnd
        continue
      }
      const { path, name, type, cwd } = tag.attrs
      try {
        if (!gen) throw new Error('fumadocs-typescript is not installed')
        // A table from type="" alone is written to a temp.ts in the working folder, where the site's build runs: the
        // docs app. Its import('...') paths start there, so the generator runs from there too
        const here = process.cwd()
        if (typeof path !== 'string') process.chdir(appRoot(dir, root))
        const docs = await gen
          .generateTypeTable(
            { path: typeof path === 'string' ? path : undefined, name: typeof name === 'string' ? name : undefined, type: typeof type === 'string' ? decode(type) : undefined },
            { basePath: cwd === true ? appRoot(dir, root) : dir },
          )
          .finally(() => process.chdir(here))
        const md = docs
          .map((d) => typeTableMarkdown(d.entries))
          .filter(Boolean)
          .join('\n\n')
        if (!md) throw new Error('empty')
        out += `${md}\n`
        filled++
      } catch {
        // As AutoTypeTable the import lists it under components with no match, rather than showing the raw tag
        // Only path and name are kept: a type="" holding < or > would break the tag when the import reads it
        out += `${indent}<AutoTypeTable${['path', 'name'].map((k) => (typeof tag.attrs[k] === 'string' ? ` ${k}="${tag.attrs[k]}"` : '')).join('')} />\n`
        failed++
      }
      i = tag.end
      if (text[i] === '\n') i++
    }
    f.data = enc.encode(out)
  }
  return { filled, failed }
}
