#!/usr/bin/env -S npx tsx
// Writes docs/plugin-api.md, the plugin API reference on the docs site, from the TSDoc in
// packages/plugin-api/src/types.ts (and the note shape from @hatch/vault). Agents and people
// who only have the docs site read every method there, with what it returns.
//   npx tsx scripts/build-plugin-reference.ts          write it
//   npx tsx scripts/build-plugin-reference.ts --check  fail if it's out of date (the test runs this)
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const REFERENCE = resolve(root, 'docs/plugin-api.md')

/** What goes on the page, in order: what a plugin is handed first, then what it registers */
const SECTIONS: { title: string; intro?: string; names: string[] }[] = [
  {
    title: 'The plugin and its context',
    intro: "A community plugin's `main.js` is `export default { activate(ctx) { ... } }`. `ctx` has a part for each permission in the manifest, and only those.",
    names: ['HatchPlugin', 'PluginContext', 'PluginManifest', 'Permission', 'Disposable', 'Cleanup', 'PluginSettings'],
  },
  { title: 'Notes', intro: 'With `vault:read`, or `vault:write`, which includes it.', names: ['VaultReader', 'VaultWriter', 'NoteMeta', 'VaultEvent', 'SearchHit', 'TreeNode', 'Awaitable'] },
  { title: 'The window', names: ['WorkspaceApi'] },
  { title: 'Screens, commands and panels', intro: 'With `ui`.', names: ['UiApi', 'View', 'ViewProps', 'Command', 'Panel', 'StatusItem', 'SettingsTab'] },
  { title: 'The open note', intro: 'With `editor`.', names: ['EditorApi'] },
  { title: 'Live channels', intro: 'With `live`.', names: ['LiveApi', 'Channel', 'Peer', 'Json'] },
  { title: 'The AI chat', intro: 'With `agent`.', names: ['AgentApi', 'AgentTool'] },
  { title: 'Components and site looks', intro: 'With `site`.', names: ['SiteApi', 'PluginComponent', 'PluginLook'] },
  { title: 'Data sources and actions', intro: 'With `data`.', names: ['DataApi', 'DataSource', 'DataAction', 'DataParams'] },
  { title: 'This computer', intro: 'With `local`, in the desktop app.', names: ['LocalApi', 'LocalResult', 'LocalResponse', 'PluginLocal', 'LocalCommand', 'LocalSecret'] },
]

const FILES = ['packages/plugin-api/src/types.ts', 'packages/vault/src/noteIndex.ts', 'packages/vault/src/vaultTypes.ts']

type Decl = ts.InterfaceDeclaration | ts.TypeAliasDeclaration

function declarations(): Map<string, { decl: Decl; file: ts.SourceFile }> {
  const out = new Map<string, { decl: Decl; file: ts.SourceFile }>()
  for (const f of FILES) {
    const file = ts.createSourceFile(f, readFileSync(resolve(root, f), 'utf8'), ts.ScriptTarget.ES2022, true)
    file.forEachChild((n) => {
      if ((ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) && !out.has(n.name.text))
        out.set(n.name.text, { decl: n, file })
    })
  }
  return out
}

/** The TSDoc of a node: its text, and its @example code blocks, without the comment stars */
function docOf(node: ts.Node, file: ts.SourceFile): { text: string; example: string } {
  const ranges = ts.getLeadingCommentRanges(file.text, node.getFullStart()) ?? []
  const last = ranges.filter((r) => file.text.slice(r.pos, r.pos + 3) === '/**').at(-1)
  if (!last) return { text: '', example: '' }
  const body = file.text
    .slice(last.pos + 3, last.end - 2)
    .split('\n')
    .map((l) => l.replace(/^\s*\* ?/, ''))
    .join('\n')
    .trim()
  const [text, example = ''] = body.split(/^@example\s*$/m)
  return {
    text: text!
      .trim()
      .replace(/\n(?!\n)/g, ' ')
      .replace(/ {2,}/g, ' '),
    example: example.trim(),
  }
}

/** A member's signature as written, on one line, without its comment */
function signature(member: ts.Node, file: ts.SourceFile): string {
  return member
    .getText(file)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/;$/, '')
}

function render(): string {
  const decls = declarations()
  const missing = SECTIONS.flatMap((s) => s.names).filter((n) => !decls.has(n))
  if (missing.length) throw new Error(`Not found for the plugin reference: ${missing.join(', ')}`)
  const lines = [
    '<!-- Made by scripts/build-plugin-reference.ts from the TSDoc in packages/plugin-api/src/types.ts. Change the comments there, then run the script. -->',
    '',
    'Every part of `ctx`, with what each call takes and returns. The guide with examples is [Writing a Hatch plugin](plugins.md). In a community plugin, calls that ask the app (`search`, `read`, every write) return promises: `await` them. `notes()` and `get()` answer right away.',
    '',
  ]
  for (const s of SECTIONS) {
    lines.push(`## ${s.title}`, '')
    if (s.intro) lines.push(s.intro, '')
    for (const name of s.names) {
      const { decl, file } = decls.get(name)!
      const doc = docOf(decl, file)
      lines.push(`### ${name}`, '')
      if (doc.text) lines.push(doc.text, '')
      if (ts.isTypeAliasDeclaration(decl)) {
        lines.push('```ts', decl.getText(file).replace(/^export /, ''), '```', '')
      } else {
        const ext = decl.heritageClauses?.map((h) => h.getText(file)).join(' ')
        if (ext)
          lines.push(
            `Has everything in ${ext
              .replace(/^extends /, '')
              .split(/,\s*/)
              .map((n) => `\`${n}\``)
              .join(', ')}, plus:`,
            '',
          )
        // A list, not a table: signatures are long, and a list reads on a phone
        for (const m of decl.members) {
          const d = docOf(m, file)
          lines.push(`- \`${signature(m, file)}\`${d.text ? `<br>${d.text}` : ''}`)
        }
        lines.push('')
      }
      if (doc.example) lines.push(doc.example, '')
      for (const m of ts.isInterfaceDeclaration(decl) ? decl.members : []) {
        const d = docOf(m, file)
        if (d.example) lines.push(`\`${m.name?.getText(file)}\`:`, '', d.example, '')
      }
    }
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function pluginReference(): string {
  return `# Plugin API reference\n\n${render()}`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = pluginReference()
  if (process.argv.includes('--check')) {
    let now = ''
    try {
      now = readFileSync(REFERENCE, 'utf8')
    } catch {}
    if (now !== text) {
      console.error('docs/plugin-api.md is out of date. Run: npx tsx scripts/build-plugin-reference.ts')
      process.exit(1)
    }
  } else {
    writeFileSync(REFERENCE, text)
    console.log(`Wrote ${REFERENCE.replace(`${root}/`, '')}`)
  }
}
