import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ABOUT_TOOL_DESCRIPTION, aboutHatch } from '@hatch/about'
import {
  allBlocks,
  BLOCKS,
  blockDef,
  checkComponent,
  COMPONENTS_DIR,
  componentFile,
  componentGuide,
  componentMakingGuide,
  customBlocks,
  MAX_COMPONENTS,
  parseBlock,
  readComponents,
  setCustomBlocks,
  SLIDES_GUIDE,
} from '@hatch/blocks'
import { content as queryVault } from '@hatch/content'
import { addToSection, setFrontmatterField } from '@hatch/markdown'
import { checkStyle, readSiteTemplates, styleGuide, TEMPLATES } from '@hatch/publish/style'
import {
  basename,
  dirname,
  fillTemplate,
  confirmedDate,
  formatDate,
  type FileSystem,
  hiddenFromAgents,
  isHiddenPath,
  joinPath,
  moveWithLinks,
  recordAgentWrites,
  sanitizeName,
  staleNote,
  stripExt,
  Vault,
} from '@hatch/vault'
import { checkTokens, findTokens, tokenGuide } from '@hatch/theme'
import { Wiki, WIKI_NOTE, wikiTools } from '@hatch/wiki-model'
import { z } from 'zod'
import { registerRoutineTools } from './routineTools.ts'
import { addFriction, FRICTION_NOTE, frictionLines, keyRefusal, relatedNotes, repeatWorkPrompt } from './agentNotes.ts'

export interface HatchMcpOptions {
  fs: FileSystem
  name?: string
  /** Disallow create/append. Default false. */
  readOnly?: boolean
}

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const json = (v: unknown) => text(JSON.stringify(v, null, 2))
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })
const keyIn = (...parts: unknown[]) => {
  const why = keyRefusal(...parts)
  return why ? fail(why) : null
}

/**
 * An MCP server over a vault. The index refreshes before each call when it is
 * older than a second, so edits made in the app (or any editor) are seen.
 */
export async function createHatchMcpServer({ fs: disk, name = 'Vault', readOnly = false }: HatchMcpOptions) {
  // What each tool wrote, so the agent log hashes the agent's own bytes, not a save someone made just after
  const written = new Map<string, Uint8Array | string>()
  const fs = new Proxy(disk, {
    get(target, key, receiver) {
      const v = Reflect.get(target, key, receiver) as unknown
      if (key !== 'writeText' && key !== 'writeBinary') return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      return async (path: string, data: string | Uint8Array) => {
        await (v as (p: string, d: typeof data) => Promise<void>).call(target, path, data)
        written.set(path, data)
      }
    },
  })
  const vault = await Vault.open(fs, name)
  // The vault's own components, so the guide and checks know them like the app does
  let componentsKey = ''
  const loadComponents = async () => {
    const files = vault.entries().filter((e) => componentFile(e.path) !== null)
    const key = files.map((e) => `${e.path}:${e.mtime ?? ''}`).join('|')
    if (key === componentsKey) return
    componentsKey = key
    const read = readComponents(await Promise.all(files.map(async (e) => ({ path: e.path, text: await fs.readText(e.path).catch(() => null) }))))
    setCustomBlocks(read.flatMap((c) => (c.def ? [c.def] : [])))
  }
  await loadComponents()
  let indexedAt = Date.now()
  // Only files whose mtime or size changed are re-read
  const fresh = async () => {
    if (Date.now() - indexedAt > 1000) {
      await vault.syncFromDisk()
      await vault.moveLog.load()
      await loadComponents()
      indexedAt = Date.now()
    }
    return vault
  }
  // Hidden is judged on the path the vault will really use: "Notes\\.trash" joins into "Notes/.trash"
  const hiddenAfterJoin = (...parts: string[]) => {
    try {
      return isHiddenPath(joinPath(...parts))
    } catch {
      return true
    }
  }
  const visible = (p: string | null | undefined): p is string => !!p && p.endsWith('.md') && !isHiddenPath(p)
  // A note whose owner set `agents: false` doesn't exist as far as these tools go: not found, listed, read or written
  const shown = (v: Vault, p: string | null | undefined): p is string => visible(p) && !hiddenFromAgents(v.get(p)?.frontmatter)

  const server = new McpServer(
    { name: 'hatch', version: '0.0.1' },
    {
      instructions: `The person's own notes ("${name}" vault): their decisions, preferences, plans, rules and people. Call search_notes before answering what they decided or asking them. When asked to remember or note something, save it here, not in your own memory. Paths are vault-relative, like "Projects/Cabin.md". Before filing anything, call vault_guide once to learn where things go (folders, tags, properties, templates, daily notes, and the owner's own rules). Search before creating to avoid duplicates. Link notes with [[Note Name]]. To give a person a link that opens a note in the Hatch app, write hatch://open/ and its path without .md, spaces as dashes ("Projects/Lake cabin.md" is hatch://open/Projects/Lake-cabin). Paths and links keep working after a note is renamed or moved in Hatch. For slides or a presentation, call the slides tool first. Prefer appending or editing a section over rewriting a note. If the vault slows you down, call report_friction.`,
    },
  )

  // Which notes an agent wrote, so the attention map can tell its work from the person's. Named the way the client names itself
  const wrote = (...paths: string[]) => {
    const bytes = new Map(paths.flatMap((p) => (written.has(p) ? [[p, written.get(p)!] as const] : [])))
    written.clear()
    return recordAgentWrites(disk, paths, server.server.getClientVersion()?.name ?? '', new Date(), bytes)
  }

  const FM = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/
  const splitFm = (text: string) => {
    const m = FM.exec(text)
    return m ? { fm: m[0], body: text.slice(m[0].length) } : { fm: null as string | null, body: text }
  }
  /** A note at exactly this path, with or without `.md` */
  const exact = (v: Vault, note: string) => {
    const path = v.get(note) ? note : v.get(`${note}.md`) ? `${note}.md` : null
    return shown(v, path) ? path : null
  }
  const direct = (v: Vault, note: string) => {
    const path = exact(v, note) ?? v.resolveLink(note)
    return shown(v, path) && v.get(path) ? path : null
  }
  /**
   * A note by path or name. A path that was renamed or moved in Hatch since
   * leads to where the note is now, before any other note that only shares its name.
   */
  const find = (v: Vault, note: string) => {
    const hit = exact(v, note)
    if (hit) return hit
    if (note.includes('/') || /\.md$/i.test(note)) {
      const to = v.moveLog.follow(note.replace(/^\/+/, ''), (p) => exact(v, p) !== null)
      if (to) return exact(v, to)
    }
    return direct(v, note)
  }

  /** How this vault is organised, learned from what is in it. */
  const guide = async (v: Vault) => {
    const notes = v.allNotes().filter((n) => shown(v, n.path))
    const folders = new Map<string, number>()
    for (const n of notes) {
      const parts = n.path.split('/').slice(0, -1)
      for (let i = 1; i <= Math.min(2, parts.length); i++) {
        const f = parts.slice(0, i).join('/')
        folders.set(f, (folders.get(f) ?? 0) + 1)
      }
    }
    const props = new Map<string, { count: number; examples: Set<string> }>()
    for (const n of notes)
      for (const [k, val] of Object.entries(n.frontmatter)) {
        const e = props.get(k) ?? { count: 0, examples: new Set() }
        e.count++
        if (e.examples.size < 3 && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) e.examples.add(String(val))
        props.set(k, e)
      }
    const templateFolder = [...folders.keys()].find((f) => /^(_?templates?)$/i.test(basename(f)))
    const daily = new Map<string, number>()
    for (const n of notes) if (/^\d{4}-\d{2}-\d{2}$/.test(n.name)) daily.set(dirname(n.path), (daily.get(dirname(n.path)) ?? 0) + 1)
    const dailyFolder = [...daily].sort((a, b) => b[1] - a[1])[0]
    let rules: string | null = null
    for (const p of ['AGENTS.md', '.hatch/AGENTS.md']) {
      rules = await v.fs.readText(p).catch(() => null)
      if (rules) break
    }
    // Plugins that write notes in their own formats say how in an AGENTS.md beside their manifest
    const plugins: Record<string, string> = {}
    const pluginDirs = (await v.fs.list('.hatch/plugins').catch(() => [])).filter((e) => /^\.hatch\/plugins\/[^/]+\/AGENTS\.md$/.test(e.path)).slice(0, 20)
    for (const e of pluginDirs) {
      const text = await v.fs.readText(e.path).catch(() => '')
      if (text.trim()) plugins[e.path.split('/')[2]!] = text.slice(0, 8000)
    }
    // What earlier agents found hard here, newest last, so this one doesn't trip on it too
    const friction = v.get(FRICTION_NOTE) && shown(v, FRICTION_NOTE) ? frictionLines(await v.read(FRICTION_NOTE)) : []
    return {
      notes: notes.length,
      folders: Object.fromEntries([...folders].sort((a, b) => b[1] - a[1]).slice(0, 40)),
      tags: Object.fromEntries([...v.tags()].sort((a, b) => b[1] - a[1]).slice(0, 30)),
      properties: Object.fromEntries(
        [...props]
          .sort((a, b) => b[1].count - a[1].count)
          .slice(0, 15)
          .map(([k, e]) => [k, { notes: e.count, examples: [...e.examples] }]),
      ),
      templates: templateFolder ? notes.filter((n) => n.path.startsWith(templateFolder + '/')).map((n) => n.name) : [],
      templateFolder: templateFolder ?? null,
      dailyNotes: dailyFolder && dailyFolder[1] >= 2 ? { folder: dailyFolder[0], format: 'YYYY-MM-DD' } : null,
      rules: rules ?? 'No AGENTS.md in this vault. Follow the patterns above.',
      ...(Object.keys(plugins).length ? { plugins } : {}),
      ...(friction.length ? { friction } : {}),
    }
  }

  server.registerTool(
    'components',
    {
      title: 'How to write components',
      description: `Exact syntax for components (charts, forms, progress bars, buttons, tables of contents, tabs, and the vault's own), with an example of each. Call before putting one in a note. Built in: ${BLOCKS.map((b) => b.name).join(', ')}.`,
      inputSchema: { names: z.array(z.string()).optional().describe('Only these components. Omit for all') },
    },
    async ({ names }) => {
      await fresh()
      return text(componentGuide(names))
    },
  )

  server.registerTool(
    'make_component',
    {
      title: 'How to make a component',
      description: `How to make a new kind of component (a block of the owner's own, like a carousel or a pull quote): the file format, template rules, allowed CSS and theme tokens, and a worked example. Call before save_component. Components are files at ${COMPONENTS_DIR}/<name>.yaml.`,
    },
    async () => text(componentMakingGuide()),
  )

  server.registerTool(
    'slides',
    {
      title: 'How to write slides',
      description:
        'How a note becomes a slide deck (slides: true, --- between slides, Note: for speaker notes), the layouts Hatch picks, how much fits on a slide, and how to turn a page into well paced slides. Call before writing or converting a deck.',
    },
    async () => text(SLIDES_GUIDE),
  )

  server.registerTool(
    'check_component',
    {
      title: 'Check a component',
      description: 'Checks the text inside a component block (without the ``` fences) the way the editor does. Returns problems with line numbers, or "No problems".',
      inputSchema: { name: z.string().describe('The component, like chart'), source: z.string().describe('The YAML inside the fences') },
    },
    async ({ name, source }) => {
      await fresh()
      if (!blockDef(name))
        return fail(
          `No component called "${name}". Components: ${allBlocks()
            .map((b) => b.name)
            .join(', ')}`,
        )
      const found = parseBlock(name, source).diagnostics
      return text(found.length ? found.map((d) => `Line ${d.line + 1} (${d.severity}): ${d.message}`).join('\n') : 'No problems')
    },
  )

  server.registerTool(
    'check_component_file',
    {
      title: 'Check a component file',
      description: `Checks a whole component file (${COMPONENTS_DIR}/<name>.yaml) the way save_component will, without saving it: the file, its template and CSS, and its example drawn with its own keys. Returns every problem, or "No problems".`,
      inputSchema: {
        name: z.string().describe('The block name, lowercase with dashes, like "carousel"'),
        content: z.string().describe('The whole YAML file'),
      },
    },
    async ({ name, content }) => {
      const block = name
        .trim()
        .toLowerCase()
        .replace(/\.ya?ml$/, '')
      const { errors, warnings } = checkComponent(`${COMPONENTS_DIR}/${block}.yaml`, content.replace(/\r\n/g, '\n'))
      const problems = [...errors, ...warnings]
      return text(problems.length ? problems.map((p) => `- ${p}`).join('\n') : 'No problems')
    },
  )

  // A blog or portfolio's look: typed template and style in .hatch/site.json (docs/site-templates.md)
  const siteJson = async (): Promise<Record<string, unknown> | null> => {
    try {
      const v: unknown = JSON.parse(await fs.readText('.hatch/site.json'))
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  const problemsText = (problems: string[]) => (problems.length ? problems.map((p) => `- ${p}`).join('\n') : 'No problems')

  server.registerTool(
    'site_look',
    {
      title: 'How to change the site’s look',
      description:
        'Every setting for a blog or portfolio’s look (template and style in .hatch/site.json): its range or choices and the plain words that mean it ("airier" is space, "bolder headings" is headingWeight). Also the templates, the site’s current template and style, and any problems. Call before changing how the site looks; never write CSS for something a setting covers.',
    },
    async () => {
      const site = await siteJson()
      const saved = await readSiteTemplates({ fs })
      const templates = [
        ...TEMPLATES.map((t) => `- ${t.id}: ${t.help}`),
        ...saved.templates.map((t) => `- ${t.id} (saved in .hatch/site-templates/${t.id}.json, starts from ${t.base ?? 'hatch'}): ${t.name}${t.help ? `. ${t.help}` : ''}`),
      ].join('\n')
      const savedHow = 'To save a look for reuse, write .hatch/site-templates/<id>.json as { "name", "help", "base" (a built-in id), "style" } and set "template": "<id>" in site.json.'
      const now = site
        ? `Now: ${JSON.stringify({ kind: site.kind, template: site.template, style: site.style ?? {}, ...(site.parts ? { parts: site.parts } : {}) }, null, 2)}\nProblems:\n${problemsText([...checkStyle(site.template, site.style ?? {}, saved.templates), ...saved.problems])}`
        : 'There is no .hatch/site.json yet.'
      return text(`${styleGuide()}\n\n## Templates\n${templates}\n${savedHow}\n\n## This site\n${now}`)
    },
  )

  server.registerTool(
    'check_site_style',
    {
      title: 'Check a site style',
      description:
        'Checks a template and style for .hatch/site.json the way publishing does, without saving. Returns every problem in plain words, like "style.width is 2000; it takes 360 to 960.", or "No problems".',
      inputSchema: {
        template: z.string().optional().describe('A template id, like quiet, or one saved in .hatch/site-templates. Leave out for the default'),
        style: z.record(z.string(), z.unknown()).describe('The style object'),
      },
    },
    async ({ template, style }) => text(problemsText(checkStyle(template, style, (await readSiteTemplates({ fs })).templates))),
  )

  server.registerTool(
    'design_tokens',
    {
      title: 'Design tokens',
      description:
        'Every --h-* token (colors, fonts, sizes, motion) the app, editor, components and themes use: what it does, its kind and the words that mean it. find: best matches for a request ("rounder cards"). check: names and values to check (kind, safety, contrast) before writing them.',
      inputSchema: {
        find: z.string().max(200).optional(),
        check: z.record(z.string(), z.string()).optional().describe('Like {"--h-accent": "#0a7"}'),
        dark: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ find, check, dark }) => {
      if (check) return text(problemsText(checkTokens(check, dark ? { appearance: 'dark' } : {}).map((p) => `${p.token}: ${p.problem}`)))
      if (!find) return text(tokenGuide())
      const hits = findTokens(find)
      return hits.length ? json(hits) : text(`No token matches "${find}". Call without find for all of them.`)
    },
  )

  server.registerTool(
    'about_hatch',
    {
      title: 'What Hatch can do',
      description: ABOUT_TOOL_DESCRIPTION,
      inputSchema: { question: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ question }) => text(aboutHatch(question)),
  )

  server.registerTool(
    'vault_guide',
    {
      title: 'How this vault is organised',
      description:
        "Folders, tags, properties, templates and daily notes in use, plus the owner's filing rules from AGENTS.md, the note formats of the vault's plugins (chat, tasks...), and what slowed earlier agents (friction). Call once before creating or moving notes.",
    },
    async () => json(await guide(await fresh())),
  )

  server.registerTool(
    'search_notes',
    {
      title: 'Search notes',
      description:
        'The person’s decisions, plans, rules and people: search before asking them. Ranked search of titles, tags, text. Filters: `#tag` `path:X` `prop:value` `-word`. Gives paths, titles, snippets, up to 2 linked notes as `related`.',
      inputSchema: { query: z.string().describe('Words to look for. Empty returns recent notes.'), limit: z.number().int().min(1).max(50).default(10) },
    },
    async ({ query, limit }) => {
      const v = await fresh()
      const hits = v
        .search(query, limit + 20)
        .filter((h) => shown(v, h.path))
        .slice(0, limit)
        .map(({ path, title, snippet }) => ({ path, title, snippet, updated: confirmedDate(v.get(path) ?? {}) }))
      return json([
        ...hits,
        ...(query.trim()
          ? relatedNotes(
              v,
              hits.map((h) => h.path),
              (p) => shown(v, p),
            )
          : []),
      ])
    },
  )

  server.registerTool(
    'list_notes',
    {
      title: 'List notes',
      description: 'List notes, optionally inside one folder, with their titles and tags.',
      inputSchema: { folder: z.string().optional().describe('Folder path, like "Projects". Omit for the whole vault.') },
    },
    async ({ folder }) => {
      const v = await fresh()
      const prefix = folder ? folder.replace(/\/$/, '') + '/' : ''
      return json(
        v
          .allNotes()
          .filter((n) => shown(v, n.path) && (!prefix || n.path.startsWith(prefix)))
          .map((n) => ({ path: n.path, title: n.title, tags: n.tags, updated: confirmedDate(n) })),
      )
    },
  )

  server.registerTool(
    'query_notes',
    {
      title: 'Query notes',
      description:
        'Find notes by their properties, like a database: filter by folder, tag and property values, sort, and page. Property values come back typed (numbers, true/false, lists). Use it for questions like "open tasks due this week" or "the 5 newest posts". For words in the text use search_notes.',
      inputSchema: {
        folder: z.string().optional().describe('Only notes in this folder and the folders inside it'),
        tag: z.string().optional().describe('Only notes with this tag (or one inside it)'),
        where: z
          .array(z.object({ property: z.string(), op: z.enum(['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'exists']).default('='), value: z.unknown().optional() }))
          .optional()
          .describe('Conditions on properties, all of which must hold. Also title, path, date (YYYY-MM-DD) and mtime. Text compares without case; "in" takes a list'),
        sort: z.array(z.object({ property: z.string(), direction: z.enum(['asc', 'desc']).default('asc') })).optional(),
        limit: z.number().int().min(1).max(200).default(50),
        page: z.number().int().min(1).default(1),
      },
    },
    async ({ folder, tag, where, sort, limit, page }) => {
      const v = await fresh()
      const c = queryVault(v)
      let q = (folder ? c.collection(folder) : c.notes()).filter((e) => shown(v, e.path))
      if (tag) q = q.tagged(tag)
      try {
        for (const w of where ?? []) q = q.where(w.property, w.op, w.value)
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e))
      }
      for (const s of sort ?? []) q = q.sort(s.property, s.direction)
      const r = q.paginate(page, limit)
      return json({
        total: r.total,
        page: r.page,
        pages: r.pages,
        notes: r.items.map((e) => ({ path: e.path, title: e.title, tags: e.tags, date: e.date, updated: confirmedDate(v.get(e.path) ?? e), properties: e.data })),
      })
    },
  )

  server.registerTool(
    'read_note',
    {
      title: 'Read note',
      description: 'Read a note by path or by name (wikilink style). Returns the Markdown plus properties, outgoing links and backlinks.',
      inputSchema: { note: z.string().describe('Path like "Projects/Cabin.md", or a name like "Cabin"') },
    },
    async ({ note }) => {
      const v = await fresh()
      const path = find(v, note)
      if (!path) return fail(`No note found for "${note}". Try search_notes.`)
      const meta = v.get(path)!
      const stale = staleNote(meta)
      const moved = !exact(v, note) && path !== direct(v, note) ? { moved: `"${note}" was renamed or moved. Use its path now, "${path}".` } : {}
      return json({
        path,
        ...moved,
        title: meta.title,
        updated: confirmedDate(meta),
        ...(stale ? { stale } : {}),
        properties: meta.frontmatter,
        tags: meta.tags,
        links: meta.links,
        backlinks: v
          .backlinks(path)
          .map((b) => b.note.path)
          .filter((p) => shown(v, p)),
        markdown: await v.read(path),
      })
    },
  )

  registerRoutineTools(server, fs, readOnly)

  server.registerTool('list_tags', { title: 'List tags', description: 'All tags in the vault with how many notes use each.' }, async () =>
    json(Object.fromEntries([...(await fresh()).tags()].sort((a, b) => b[1] - a[1]))),
  )

  if (!readOnly) {
    server.registerTool(
      'save_component',
      {
        title: 'Save a component',
        description: `Create a component, or replace one of the vault's own, as its whole YAML file (${COMPONENTS_DIR}/<name>.yaml). It is checked first: nothing is saved while anything is wrong, and you get the problems to fix. Call make_component first.`,
        inputSchema: {
          name: z.string().describe('The block name, lowercase with dashes, like "carousel" or "pull-quote"'),
          content: z.string().describe('The whole YAML file: title, description, icon, keywords, keys, example, template, style'),
        },
      },
      async ({ name: raw, content }) => {
        const block = raw
          .trim()
          .toLowerCase()
          .replace(/\.ya?ml$/, '')
        const key = keyIn(content)
        if (key) return key
        await fresh()
        const own = customBlocks()
        if (own.length >= MAX_COMPONENTS && !own.some((b) => b.name === block)) return fail(`The vault already has ${MAX_COMPONENTS} components, the most it can have. Change one of them instead.`)
        const path = `${COMPONENTS_DIR}/${block}.yaml`
        const { errors, warnings } = checkComponent(path, content.replace(/\r\n/g, '\n'))
        const problems = [...errors, ...warnings]
        if (problems.length) return fail(`Nothing was saved. Fix these and save again:\n${problems.map((e) => `- ${e}`).join('\n')}`)
        await fs.writeText(path, content.endsWith('\n') ? content : `${content}\n`)
        indexedAt = 0
        componentsKey = ''
        await fresh()
        return text(`Saved ${path}. \`\`\`${block} blocks now work in every note.`)
      },
    )

    server.registerTool(
      'create_note',
      {
        title: 'Create note',
        description: 'Create a new note. Picks a free file name if the title is taken. Returns the new path. For charts, forms and other components in the body, call components first.',
        inputSchema: {
          title: z.string().min(1),
          folder: z.string().default('').describe('Folder to put it in, like "Inbox". Created if missing.'),
          content: z.string().default('').describe('Markdown body. Starts with a "# Title" heading if you do not include one.'),
          template: z.string().optional().describe('Name of a template from vault_guide. Its {{title}}, {{date}} and {{time}} are filled in, then content is added after it.'),
          properties: z
            .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]))
            .optional()
            .describe('Frontmatter properties, like {"status": "draft"}'),
          tags: z.array(z.string()).optional().describe('Tags without #, stored in the tags property'),
        },
      },
      async ({ title, folder, content, template, properties, tags }) => {
        const key = keyIn(title, content, properties, tags)
        if (key) return key
        const v = await fresh()
        if (hiddenAfterJoin(folder)) return fail('Notes cannot be created in hidden folders.')
        let start = ''
        if (template) {
          const g = await guide(v)
          const tpath = g.templateFolder ? `${g.templateFolder}/${template.replace(/\.md$/, '')}.md` : null
          const ttext = tpath && v.get(tpath) ? await v.read(tpath) : null
          if (ttext === null) return fail(`No template named "${template}". Templates: ${g.templates.join(', ') || 'none'}.`)
          start = fillTemplate(ttext, { title, date: new Date() })
        }
        const { fm: tfm, body: tbody } = splitFm(start)
        let fm = tfm
        for (const [k, val] of Object.entries(properties ?? {})) fm = setFrontmatterField(fm, k, val)
        if (tags?.length)
          fm = setFrontmatterField(
            fm,
            'tags',
            tags.map((t) => t.replace(/^#/, '')),
          )
        let body = [tbody.trim(), content.trim()].filter(Boolean).join('\n\n')
        if (!body.startsWith('# ')) body = `# ${title}${body ? '\n\n' + body : ''}`
        const meta = await v.create(folder, title, (fm ?? '') + body + '\n')
        indexedAt = Date.now()
        await wrote(meta.path)
        return json({ path: meta.path, title: meta.title })
      },
    )

    server.registerTool(
      'append_to_note',
      {
        title: 'Append to note',
        description: 'Append Markdown to the end of an existing note, separated by a blank line. Existing text is never rewritten.',
        inputSchema: { note: z.string(), content: z.string().min(1) },
      },
      async ({ note, content }) => {
        const key = keyIn(content)
        if (key) return key
        const v = await fresh()
        const path = find(v, note)
        if (!path) return fail(`No note found for "${note}".`)
        const current = await v.read(path)
        const sep = current === '' ? '' : current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n'
        await v.write(path, current + sep + content.replace(/\n*$/, '\n'))
        indexedAt = Date.now()
        await wrote(path)
        return json({ path, appended: content.length })
      },
    )

    server.registerTool(
      'replace_in_note',
      {
        title: 'Replace text in a note',
        description: 'Replace one exact piece of text in a note. The text must appear exactly once, so include enough around it to be unique. Use for small corrections.',
        inputSchema: { note: z.string(), find: z.string().min(1), replace: z.string() },
      },
      async ({ note, find: needle, replace }) => {
        const key = keyIn(replace)
        if (key) return key
        const v = await fresh()
        const path = find(v, note)
        if (!path) return fail(`No note found for "${note}".`)
        const text = await v.read(path)
        const count = text.split(needle).length - 1
        if (count !== 1) return fail(count ? `That text appears ${count} times. Include more around it.` : 'That text is not in the note.')
        await v.write(
          path,
          text.replace(needle, () => replace),
        )
        indexedAt = Date.now()
        await wrote(path)
        return json({ path, replaced: true })
      },
    )

    server.registerTool(
      'add_to_section',
      {
        title: 'Add to a section',
        description: 'Add Markdown at the end of the section under a heading, before the next heading of the same or higher level. Creates the heading at the end of the note if missing.',
        inputSchema: { note: z.string(), heading: z.string().describe('Heading text without #'), content: z.string().min(1) },
      },
      async ({ note, heading, content }) => {
        const key = keyIn(heading, content)
        if (key) return key
        const v = await fresh()
        const path = find(v, note)
        if (!path) return fail(`No note found for "${note}".`)
        const done = addToSection(await v.read(path), heading, content)
        await v.write(path, done.text)
        indexedAt = Date.now()
        await wrote(path)
        return json({ path, section: heading, created: done.created })
      },
    )

    server.registerTool(
      'move_note',
      {
        title: 'Move or rename a note',
        description: "Move a note to another folder and/or give it a new name. Links to it are updated, in other notes and in the note's own links to things beside it.",
        inputSchema: {
          note: z.string(),
          folder: z.string().optional().describe('New folder; omit to keep the current one'),
          name: z.string().optional().describe('New name without .md; omit to keep it'),
        },
      },
      async ({ note, folder, name: newName }) => {
        const v = await fresh()
        const path = find(v, note)
        if (!path) return fail(`No note found for "${note}".`)
        const dir = folder ?? dirname(path)
        const target = joinPath(dir, `${sanitizeName(newName ?? stripExt(basename(path)))}.md`)
        if (hiddenAfterJoin(dir) || isHiddenPath(target)) return fail('Notes cannot be moved into hidden folders.')
        if (target === path) return json({ path })
        if (v.findPath(target) && v.findPath(target)!.toLowerCase() !== path.toLowerCase()) return fail(`"${v.findPath(target)}" already exists.`)
        // The same link fixing as the app: links that still find the note are left alone, the rest keep their kind
        // of path, and the note's .assets folder and canvas cards follow it
        let done
        try {
          done = await moveWithLinks(v, path, target)
        } catch (e) {
          return fail(e instanceof Error ? e.message : String(e))
        }
        indexedAt = Date.now()
        return json({ from: path, to: target, linksUpdatedIn: done.updated, ...(done.failed.length ? { linksNotUpdatedIn: done.failed } : {}) })
      },
    )

    // Work an agent redoes by hand every week should become something durable. The agent
    // doing the repeat work is the one who knows what it is, so it proposes and the owner says yes
    server.registerPrompt(
      'find_repeat_work',
      {
        title: 'Find repeat work',
        description:
          'Look back at what the agent keeps being asked to do by hand, and propose a durable home in the vault for each lasting chore: a rule, a template, a saved list, a component or a plugin.',
        argsSchema: {
          days: z
            .string()
            .regex(/^\d{1,3}$/)
            .optional()
            .describe('How far back to look, in days. 14 by default'),
        },
      },
      ({ days }) => ({
        messages: [{ role: 'user' as const, content: { type: 'text' as const, text: repeatWorkPrompt(Number(days ?? 14) || 14) } }],
      }),
    )

    server.registerTool(
      'report_friction',
      {
        title: 'Report friction',
        description: `Note one thing in this vault you had to guess or that slowed you down (a missing rule, a note you could not place, duplicates). Added as a line to "${FRICTION_NOTE}" for the owner, and shown to later agents in vault_guide. Once per problem.`,
        inputSchema: {
          problem: z.string().min(3).max(300).describe('One sentence, like "No rule for where meeting notes go"'),
          fix: z.string().max(300).optional().describe('What would have helped'),
        },
      },
      async ({ problem, fix }) => {
        const key = keyIn(problem, fix)
        if (key) return key
        const v = await fresh()
        const existing = v.get(FRICTION_NOTE)
        if (existing && !shown(v, FRICTION_NOTE)) return fail('The owner keeps Agent friction.md away from agents (agents: false).')
        const r = addFriction(existing ? await v.read(FRICTION_NOTE) : null, problem, fix, new Date())
        if (!r.next) return json({ path: FRICTION_NOTE, alreadyListed: true })
        const next = r.next
        if (existing) await v.write(FRICTION_NOTE, next)
        else await v.create('', stripExt(FRICTION_NOTE), next)
        indexedAt = Date.now()
        return json({ path: FRICTION_NOTE, added: r.line })
      },
    )

    server.registerTool(
      'add_to_daily_note',
      {
        title: 'Add to the daily note',
        description: "Append to today's daily note (or another day's), creating it the way this vault names daily notes.",
        inputSchema: {
          content: z.string().min(1),
          date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional()
            .describe('YYYY-MM-DD, default today'),
        },
      },
      async ({ content, date }) => {
        const key = keyIn(content)
        if (key) return key
        const v = await fresh()
        const g = await guide(v)
        const d = date ? new Date(`${date}T12:00:00`) : new Date()
        const folder = g.dailyNotes?.folder ?? 'Journal'
        const want = joinPath(folder, `${formatDate(d, 'YYYY-MM-DD')}.md`)
        let path = v.findPath(want)
        if (path && !shown(v, path)) return fail(`The owner keeps ${String(path)} away from agents (agents: false).`)
        if (!path) path = (await v.create(dirname(want), basename(stripExt(want)), `# ${formatDate(d, 'dddd, MMM D')}\n`)).path
        const current = await v.read(path)
        const sep = current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n'
        await v.write(path, current + sep + content.replace(/\n*$/, '\n'))
        indexedAt = Date.now()
        await wrote(path)
        return json({ path })
      },
    )
  }

  // A vault that is a team wiki (its guide note is Wiki.md) also gets the wiki's own tools: drafts by the agent, comments, pages inside pages
  if (vault.has(WIKI_NOTE)) {
    const wiki = new Wiki(vault)
    for (const t of wikiTools(wiki, 'Agent')) {
      if (readOnly && !t.readOnly) continue
      server.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.input, annotations: { readOnlyHint: t.readOnly } }, async (args: Record<string, unknown>) => {
        if (!t.readOnly) {
          const key = keyIn(args)
          if (key) return key
        }
        await fresh()
        try {
          const out = await t.run(args)
          if (!t.readOnly) indexedAt = Date.now()
          return json(out)
        } catch (e) {
          return fail(e instanceof Error ? e.message : String(e))
        }
      })
    }
  }

  return { server, vault }
}

export { joinPath, sanitizeName }
export { FRICTION_NOTE, repeatWorkPrompt }
