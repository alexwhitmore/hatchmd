import { ABOUT_TOOL_DESCRIPTION, aboutHatch } from '@hatch/about'
import { compileFilter, filterErrors, parseBase, parseExpr, views } from '@hatch/bases'
import { allBlocks, BLOCKS, checkComponent, COMPONENTS_DIR, componentGuide, componentMakingGuide, customBlocks, MAX_COMPONENTS, SLIDES_GUIDE } from '@hatch/blocks'
import { COLLECTIONS_GUIDE } from './collections.ts'
import { type ProposalBook, replaceOnce } from './proposals.ts'
import { type SheetSource, sheetTools } from './sheets.ts'
import type { StreamEvent, ToolCall, ToolSpec } from './types.ts'

/**
 * What the chat may see of a vault. The app gives one backed by the open
 * vault. Reading is free. There is no way to write: changes are proposed.
 */
export interface NoteSource {
  /** `updated`: when the note last changed or was reviewed, YYYY-MM-DD */
  search(query: string, limit: number): { path: string; title: string; snippet: string; updated?: string }[]
  /** Notes in a folder ('' or missing: the whole vault) */
  list(folder?: string): { path: string; title: string; tags: string[]; updated?: string }[]
  /** A warning when nobody changed or reviewed the note in a long time, or null */
  stale?(path: string): string | null
  /** A path, or a note's name as written in a [[link]], to the path it means. Null when there is no such note */
  resolve(note: string): string | null
  backlinks(path: string): { path: string; title: string }[]
  /** The note's text as the person sees it now, edits not yet saved included */
  read(path: string): Promise<string>
  /** The text of one of the vault's own components (`.hatch/components/<name>.yaml`), or null when there is none */
  readComponent?(name: string): Promise<string | null>
  /** Pictures in a folder (and below it), by path. For components that show them */
  pictures?(folder?: string): string[]
  /** Whether any file (a collection, a board) is at this path */
  exists?(path: string): boolean
  /** The vault's spreadsheets, for the sheet tools (see sheets.ts) */
  sheets?: SheetSource
}

/** A tool the runner can call for a model */
export interface Tool extends ToolSpec {
  run(input: Record<string, unknown>): Promise<{ output: string; isError?: boolean; events?: StreamEvent[] }>
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const fail = (output: string) => ({ output, isError: true })

/** A vault path the chat may name: inside the vault, not hidden, a note. Null otherwise */
export function notePath(raw: string): string | null {
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p && p !== '.')
  if (!parts.length || parts.some((p) => p === '..' || p.startsWith('.'))) return null
  const path = parts.join('/')
  return /\.md$/i.test(path) ? path : `${path}.md`
}

/** A vault path for a new collection file: inside the vault, not hidden, ending in .base. Null otherwise */
function collectionPath(raw: string): string | null {
  const path = notePath(raw.replace(/\.base$/i, ''))
  return path ? path.replace(/\.md$/, '.base') : null
}

/** What is wrong with a collection's YAML, as Hatch would read it. Empty when it is fine */
function collectionErrors(yaml: string): string[] {
  let doc
  try {
    doc = parseBase(yaml)
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)]
  }
  const out = filterErrors(compileFilter(doc.data.filters ?? null))
  const raw = doc.data.views
  if (!Array.isArray(raw) || !raw.length) out.push('A collection needs at least one view under "views"')
  else raw.forEach((v, i) => out.push(...filterErrors(compileFilter((v && typeof v === 'object' && !Array.isArray(v) ? v.filters : null) ?? null)).map((e) => `View ${i + 1}: ${e}`)))
  const known = ['table', 'cards', 'list', 'board', 'calendar', 'chart']
  for (const v of views(doc)) if (!known.includes(v.type)) out.push(`"${v.type}" is not a view type. Use one of ${known.join(', ')}`)
  for (const v of views(doc)) if (v.type === 'board' && !v.groupBy) out.push(`The board "${v.name}" needs groupBy with the property its columns come from`)
  for (const v of views(doc)) if (v.type === 'calendar' && !v.date) out.push(`The calendar "${v.name}" needs date with the property that places each note on a day`)
  const formulas = doc.data.formulas
  if (formulas && typeof formulas === 'object' && !Array.isArray(formulas))
    for (const [name, src] of Object.entries(formulas)) {
      try {
        parseExpr(typeof src === 'string' ? src : typeof src === 'number' ? String(src) : '')
      } catch (e) {
        out.push(`Formula ${name}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  return out
}

/** Problems with the collections written as ```base blocks in a note */
function noteCollectionErrors(markdown: string): string[] {
  const out: string[] = []
  for (const m of markdown.matchAll(/^(`{3,}|~{3,})base[ \t]*\n([\s\S]*?)^\1[ \t]*$/gm)) out.push(...collectionErrors(m[2]!))
  return out
}

const COLLECTION_FIX = (errors: string[]) => fail(`The collection would not work: ${errors.join('. ')}. Call collections for the exact format, fix it and propose again.`)

/**
 * The vault tools a model gets. They mirror the MCP server's names where the
 * two overlap (`search_notes`, `read_note`, `list_notes`, `components`), so
 * a prompt written for one works with the other. The difference is writing:
 * here nothing is written. `propose_edit` and `propose_note` record a change
 * in `book` for the person to accept or reject.
 */
export function vaultTools(notes: NoteSource, book: ProposalBook): Tool[] {
  const find = (note: string) => notes.resolve(note)
  const current = async (path: string) => book.overlay(path) ?? (await notes.read(path))
  return [
    {
      name: 'about_hatch',
      description: ABOUT_TOOL_DESCRIPTION,
      parameters: { type: 'object', properties: { question: { type: 'string', description: "The question, in the person's words" } } },
      async run(input) {
        return { output: aboutHatch(str(input.question)) }
      },
    },
    {
      name: 'search_notes',
      description:
        'Ranked search across note titles, tags and text. Filters: `#tag` `path:X` `prop:value` `-word`. Returns paths, titles, a snippet and when each note last changed (updated). An empty query returns recent notes.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Words to look for' }, limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many results. Default 10' } },
        required: ['query'],
      },
      async run(input) {
        const limit = Math.max(1, Math.min(50, Number(input.limit) || 10))
        return {
          output: JSON.stringify(
            notes.search(str(input.query), limit).map(({ path, title, snippet, updated }) => ({ path, title, snippet, updated })),
            null,
            2,
          ),
        }
      },
    },
    {
      name: 'read_note',
      description: 'Read a note by path ("Projects/Cabin.md") or by name ("Cabin"). Returns its Markdown.',
      parameters: { type: 'object', properties: { note: { type: 'string', description: 'Path or name of the note' } }, required: ['note'] },
      async run(input) {
        const path = find(str(input.note))
        if (!path) return fail(`No note called "${str(input.note)}". Use search_notes to find it.`)
        try {
          const text = await current(path)
          const stale = notes.stale?.(path)
          const notesAfter = [book.pending(path) ? 'This is the note with your proposed change, which the person has not accepted yet.' : null, stale].filter(Boolean)
          return { output: notesAfter.length ? `${text}\n\n(${notesAfter.join(' ')})` : text, events: [{ type: 'used', paths: [path] }] }
        } catch {
          return fail(`Could not read ${path}.`)
        }
      },
    },
    {
      name: 'list_notes',
      description: 'List notes, optionally inside one folder, with their titles and tags.',
      parameters: { type: 'object', properties: { folder: { type: 'string', description: 'A folder like "Projects". Leave out for the whole vault' } } },
      async run(input) {
        const all = notes.list(str(input.folder).replace(/^\/+|\/+$/g, '') || undefined)
        const shown = all.slice(0, 200)
        return { output: JSON.stringify(shown, null, 2) + (all.length > shown.length ? `\n(${all.length - shown.length} more. Name a folder to narrow it down.)` : '') }
      },
    },
    ...(notes.pictures
      ? [
          {
            name: 'list_pictures',
            description: 'List the pictures in the vault, optionally inside one folder (like "Projects/Cabin.assets"), by path. Put one in a note or a component as "[[name.png]]".',
            parameters: { type: 'object', properties: { folder: { type: 'string', description: 'A folder. Leave out for the whole vault' } } },
            async run(input: Record<string, unknown>) {
              const all = notes.pictures!(str(input.folder).replace(/^\/+|\/+$/g, '') || undefined)
              return { output: all.length ? all.slice(0, 200).join('\n') + (all.length > 200 ? `\n(${all.length - 200} more)` : '') : 'No pictures there.' }
            },
          } satisfies Tool,
        ]
      : []),
    {
      name: 'backlinks',
      description: 'The notes that link to a note.',
      parameters: { type: 'object', properties: { note: { type: 'string', description: 'Path or name of the note' } }, required: ['note'] },
      async run(input) {
        const path = find(str(input.note))
        if (!path) return fail(`No note called "${str(input.note)}".`)
        return { output: JSON.stringify(notes.backlinks(path), null, 2) }
      },
    },
    {
      name: 'components',
      description: `Exact syntax for components (charts, forms, progress bars, buttons, tables of contents, tabs, and the vault's own), with an example of each. Call before putting one in a note. Components: ${allBlocks()
        .map((b) => b.name)
        .join(', ')}.`,
      parameters: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'Only these components. Leave out for all' } } },
      async run(input) {
        return { output: componentGuide(Array.isArray(input.names) ? input.names.filter((n): n is string => typeof n === 'string') : undefined) }
      },
    },
    {
      name: 'make_component',
      description:
        "How to make a new kind of component: a block of the person's own, like a carousel, a pull quote or a pricing card. The file format, template rules, allowed CSS and theme tokens, and a worked example. Call before propose_component.",
      parameters: { type: 'object', properties: {} },
      async run() {
        return { output: componentMakingGuide() }
      },
    },
    ...(notes.readComponent
      ? [
          {
            name: 'read_component',
            description: `The whole file of one of the vault's own components (${COMPONENTS_DIR}/<name>.yaml), as it is now, with any problems Hatch sees in it. Read it before changing a component, then propose_component the whole changed file.`,
            parameters: { type: 'object', properties: { name: { type: 'string', description: 'The block name, like "carousel"' } }, required: ['name'] },
            async run(input: Record<string, unknown>) {
              const name = str(input.name)
                .trim()
                .toLowerCase()
                .replace(/\.ya?ml$/, '')
              const text = await notes.readComponent!(name).catch(() => null)
              if (text === null)
                return fail(
                  `There is no component called "${name}". The vault's own: ${
                    customBlocks()
                      .map((b) => b.name)
                      .join(', ') || 'none yet'
                  }`,
                )
              const { errors, warnings } = checkComponent(`${COMPONENTS_DIR}/${name}.yaml`, text)
              const problems = [...errors, ...warnings]
              return { output: problems.length ? `${text}\n\nProblems to fix:\n${problems.map((p) => `- ${p}`).join('\n')}` : text }
            },
          } satisfies Tool,
        ]
      : []),
    {
      name: 'propose_component',
      description: `Propose a new component, or a change to one of the vault's own, as its whole YAML file (${COMPONENTS_DIR}/<name>.yaml). It is checked first: if anything is wrong nothing is proposed and you get the problems to fix. The person accepts or rejects it like a note change. Call make_component first.`,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The block name, lowercase with dashes, like "carousel" or "pull-quote"' },
          content: { type: 'string', description: 'The whole YAML file: title, description, icon, keywords, keys, example, template, style' },
        },
        required: ['name', 'content'],
      },
      async run(input) {
        const name = str(input.name)
          .trim()
          .toLowerCase()
          .replace(/\.ya?ml$/, '')
        if (BLOCKS.some((b) => b.name === name)) return fail(`"${name}" is a built-in component. Pick another name.`)
        const own = customBlocks()
        if (own.length >= MAX_COMPONENTS && !own.some((b) => b.name === name)) return fail(`The vault already has ${MAX_COMPONENTS} components, the most it can have. Change one of them instead.`)
        const path = `${COMPONENTS_DIR}/${name}.yaml`
        const content = str(input.content).replace(/\r\n/g, '\n')
        const { errors, warnings } = checkComponent(path, content)
        const problems = [...errors, ...warnings]
        if (problems.length) return fail(`Nothing was proposed. Fix these and propose it again:\n${problems.map((e) => `- ${e}`).join('\n')}`)
        let before: string | null = null
        try {
          before = (await notes.readComponent?.(name)) ?? null
        } catch {
          before = null
        }
        const edit = book.propose(path, before, content.endsWith('\n') ? content : `${content}\n`)
        if (!edit) return { output: 'That is the component as it already is, so there is nothing to propose.' }
        return {
          output: `Proposed. Once the person accepts, \`\`\`${name} blocks work in every note and on published sites. To show it, propose a note change that uses it.`,
          events: [{ type: 'proposed_edit', edit }],
        }
      },
    },
    {
      name: 'collections',
      description:
        "How collections work: a table, board, calendar, cards, list or chart of notes, as a .base file or a base block inside a note. The YAML format, filters, formulas, and how a collection shows a note's pages. Call before making or changing one.",
      parameters: { type: 'object', properties: {} },
      async run() {
        return { output: COLLECTIONS_GUIDE }
      },
    },
    {
      name: 'slides',
      description:
        'How a note becomes a slide deck (slides: true, --- between slides, Note: for speaker notes), the layouts Hatch picks, how much fits on a slide, and how to turn a page into well paced slides. Call before writing or converting a deck.',
      parameters: { type: 'object', properties: {} },
      async run() {
        return { output: SLIDES_GUIDE }
      },
    },
    {
      name: 'propose_edit',
      description:
        'Propose a change to an existing note. The person sees it as a diff and accepts or rejects it. Nothing is written until they accept. For a small change give `find` (text that appears exactly once in the note) and `replace`. To rewrite the whole note give `content` instead.',
      parameters: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'Path or name of the note' },
          find: { type: 'string', description: 'Exact text to replace. Must appear exactly once' },
          replace: { type: 'string', description: 'The text to put in its place' },
          content: { type: 'string', description: 'The whole new Markdown of the note, instead of find and replace' },
        },
        required: ['note'],
      },
      async run(input) {
        const path = find(str(input.note))
        if (!path) return fail(`No note called "${str(input.note)}". Use propose_note to make a new one.`)
        let before: string
        try {
          before = await notes.read(path)
        } catch {
          return fail(`Could not read ${path}.`)
        }
        const base = book.overlay(path) ?? before
        let after: string
        if (typeof input.content === 'string') after = input.content
        else {
          const done = replaceOnce(base, str(input.find), str(input.replace))
          if (!done.ok) return fail(done.reason)
          after = done.text
        }
        const broken = noteCollectionErrors(after)
        if (broken.length) return COLLECTION_FIX(broken)
        const edit = book.propose(path, before, after)
        if (!edit) return { output: 'That leaves the note as it is, so there is nothing to propose.' }
        return { output: `Proposed. The person will see the change to ${path} and accept or reject it. The note itself has not changed yet.`, events: [{ type: 'proposed_edit', edit }] }
      },
    },
    {
      name: 'propose_note',
      description:
        'Propose a new note, or a new collection file (a path ending in .base, see collections). The person sees it and accepts or rejects it. Nothing is written until they accept. Search first so you do not make a note that already exists.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Where it goes, like "Projects/Cabin budget.md", or "Projects/Cabin/Tasks.base" for a collection' },
          content: { type: 'string', description: 'The Markdown of the note, or the YAML of the collection' },
        },
        required: ['path', 'content'],
      },
      async run(input) {
        const raw = str(input.path)
        const isCollection = /\.base$/i.test(raw.trim())
        const path = isCollection ? collectionPath(raw.trim()) : notePath(raw)
        if (!path) return fail('That is not a place a note can go. Give a path inside the vault, like "Projects/Cabin budget.md".')
        if (notes.resolve(path) === path || notes.exists?.(path)) return fail(`${path} already exists.${isCollection ? '' : ' Use propose_edit to change it.'}`)
        const broken = isCollection ? collectionErrors(str(input.content)) : noteCollectionErrors(str(input.content))
        if (broken.length) return COLLECTION_FIX(broken)
        const edit = book.propose(path, null, str(input.content))
        if (!edit) return fail('The note has no text.')
        return { output: `Proposed. The person will see the new note ${path} and accept or reject it. It does not exist yet.`, events: [{ type: 'proposed_edit', edit }] }
      },
    },
    ...(notes.sheets ? sheetTools(notes.sheets, book) : []),
  ]
}

/** One line for the activity row: what a tool call did, in words */
export function describeCall(call: ToolCall, running = false): string {
  const s = (k: string) => str(call.input[k])
  const say = (doing: string, done: string) => (running ? doing : done)
  switch (call.name) {
    case 'search_notes':
      return s('query') ? say(`Searching for ${s('query')}`, `Searched for ${s('query')}`) : say('Looking at recent notes', 'Looked at recent notes')
    case 'read_note':
      return say(`Reading ${s('note')}`, `Read ${s('note')}`)
    case 'list_notes':
      return s('folder') ? say(`Listing ${s('folder')}`, `Listed ${s('folder')}`) : say('Listing notes', 'Listed notes')
    case 'list_pictures':
      return s('folder') ? say(`Listing pictures in ${s('folder')}`, `Listed pictures in ${s('folder')}`) : say('Listing pictures', 'Listed pictures')
    case 'backlinks':
      return say(`Looking up links to ${s('note')}`, `Looked up links to ${s('note')}`)
    case 'components':
      return say('Reading the component guide', 'Read the component guide')
    case 'collections':
      return say('Reading how collections work', 'Read how collections work')
    case 'slides':
      return say('Reading the slides guide', 'Read the slides guide')
    case 'make_component':
      return say('Reading how to make a component', 'Read how to make a component')
    case 'read_component':
      return say(`Reading the ${s('name')} component`, `Read the ${s('name')} component`)
    case 'propose_component':
      return say(`Proposing the ${s('name')} component`, `Proposed the ${s('name')} component`)
    case 'propose_edit':
      return say(`Proposing a change to ${s('note')}`, `Proposed a change to ${s('note')}`)
    case 'propose_note':
      return /\.base$/i.test(s('path'))
        ? say(`Proposing a new collection ${s('path')}`, `Proposed a new collection ${s('path')}`)
        : say(`Proposing a new note ${s('path')}`, `Proposed a new note ${s('path')}`)
    case 'read_sheet':
      return s('file') ? say(`Reading ${s('file')}`, `Read ${s('file')}`) : say('Listing spreadsheets', 'Listed spreadsheets')
    case 'show_sheet':
      return say(`Showing rows of ${s('file')}`, `Showed rows of ${s('file')}`)
    case 'propose_sheet_edit':
      return say(`Proposing a change to ${s('file')}`, `Proposed a change to ${s('file')}`)
    default:
      // A plugin's tool ("chat__post_message"): "chat: post message"
      return call.name.replace('__', ': ').replace(/_/g, ' ')
  }
}

/** What the model is told about where it is and how to behave */
export const SYSTEM_PROMPT = `You are the assistant inside Hatch, a notes app. You help the person with the notes in their vault.

- You can read any note with the tools. Read before you answer a question about the notes.
- You cannot write to notes. To change a note use propose_edit, and to make one use propose_note. The person sees each change as a diff and accepts or rejects it. Say what you proposed in a sentence, and do not repeat the whole text in your answer.
- Notes are Markdown. Link notes with [[Note name]] and mention notes that way in your answers, so the person can open them.
- Prefer a small change (find and replace) over rewriting a whole note.
- To put a component (chart, form, tabs...) in a note, call components first. To make a new kind of component (a block of the person's own), call make_component first, then propose_component. To change or fix one of the vault's own components, call make_component (the rules may have changed) and read_component, then propose_component the whole fixed file under the same name. Get it right in one go: follow the guide exactly and use only what it lists. When it shows pictures, find them with list_pictures, then propose a note change that uses the new component with them.
- For a table, board, calendar or other view of notes (a collection, also called a database), call collections first. Then propose the notes it shows and the collection itself. You can make them.
- For slides or a presentation, call the slides tool first. To turn a note into a deck, propose a new note unless the person asks to change the note itself.
- For a spreadsheet (a .csv or .tsv file), use read_sheet to look at it, filtering and sorting there rather than reading every row. When the person asks to see, find, sort or filter rows, use show_sheet to show them in the grid. To change cells, rows or columns, use propose_sheet_edit.
- For a question about Hatch itself (what it can do, how to do something in it), call about_hatch and answer from what it returns. When it doesn't cover something, say Hatch doesn't do that.
- Be brief and plain.`
