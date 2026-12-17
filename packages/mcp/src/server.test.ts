import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setCustomBlocks } from '@hatch/blocks'
import { MemoryFileSystem, readAgentLog, sha256Hex } from '@hatch/vault'
import { afterEach, describe, expect, it } from 'vitest'
import { createHatchMcpServer } from './server.ts'

async function connect(readOnly = false, more: Record<string, string> = {}) {
  const fs = new MemoryFileSystem({
    'Projects/Cabin.md': '---\nstatus: planning\n---\n# Cabin build\n\nSolar on a south slope. See [[Welcome]].\n',
    'Welcome.md': '# Welcome\n\nStart here. #start\n',
    ...more,
  })
  const { server } = await createHatchMcpServer({ fs, name: 'Test', readOnly })
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    return { error: !!r.isError, data: r.isError ? r.content[0]!.text : JSON.parse(r.content[0]!.text) }
  }
  return { client, call, fs }
}

const CAROUSEL_COMPONENT = readFileSync(join(import.meta.dirname, '../../blocks/src/testdata/carousel.yaml'), 'utf8')

describe('hatch mcp', () => {
  afterEach(() => setCustomBlocks([]))
  it('answers questions about Hatch itself', async () => {
    const { client } = await connect()
    const call = async (args: Record<string, string>) => ((await client.callTool({ name: 'about_hatch', arguments: args })) as { content: { text: string }[] }).content[0]!.text
    expect(await call({ question: 'can I present a note as slides?' })).toContain('## Slides')
    expect(await call({})).toContain('- Publishing sites:')
  })

  it('logs each write with its agent and the hash of what it wrote, even when the note changes right after', async () => {
    const { call, fs } = await connect()
    await call('append_to_note', { note: 'Welcome', content: 'From the agent.' })
    const wrote = await fs.readText('Welcome.md')
    // The person saves before the log line goes in: the line still has the agent's bytes
    await fs.writeText('Welcome.md', `${wrote}Mine.\n`)
    await new Promise((r) => {
      setTimeout(r, 20)
    })
    const [line] = await readAgentLog(fs)
    expect(line).toMatchObject({ path: 'Welcome.md', agent: 'test', hash: await sha256Hex(new TextEncoder().encode(wrote)) })
  })

  it('lists the tools', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      'about_hatch',
      'add_to_daily_note',
      'add_to_section',
      'append_to_note',
      'check_component',
      'check_component_file',
      'check_routine',
      'check_site_style',
      'components',
      'create_note',
      'design_tokens',
      'list_notes',
      'list_tags',
      'make_component',
      'move_note',
      'query_notes',
      'read_note',
      'replace_in_note',
      'report_friction',
      'routines',
      'save_component',
      'save_routine',
      'search_notes',
      'site_look',
      'slides',
      'vault_guide',
    ])
  })

  it('teaches and checks component syntax', async () => {
    const { client } = await connect()
    const raw = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    const slides = (await raw('slides', {})).content[0]!.text
    expect(slides).toContain('slides: true')
    expect(slides).toContain('Note:')
    const guide = (await raw('components', { names: ['form'] })).content[0]!.text
    expect(guide).toContain('## form: Form')
    expect(guide).toContain('folder (text, required)')
    expect(guide).not.toContain('## chart')
    expect((await raw('check_component', { name: 'progress', source: 'title: Done\nvalue: 3\n' })).content[0]!.text).toBe('No problems')
    expect((await raw('check_component', { name: 'chart', source: 'type: bars\n' })).content[0]!.text).toContain('Line 1 (error)')
    expect((await raw('check_component', { name: 'nope', source: '' })).isError).toBe(true)
  })

  it('explains the site’s look and checks a style', async () => {
    const { client, fs } = await connect()
    const raw = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text
    expect(await raw('site_look')).toContain('There is no .hatch/site.json yet.')
    await fs.writeText('.hatch/site.json', JSON.stringify({ title: 'Ada', kind: 'blog', template: 'quiet', style: { width: 2000 } }))
    const look = await raw('site_look')
    expect(look).toContain('- space (Spacing): 0.75 to 2.5. Asks: airier')
    expect(look).toContain('- quiet: ')
    expect(look).toContain('"template": "quiet"')
    expect(look).toContain('- style.width is 2000; it takes 360 to 960.')
    expect(await raw('check_site_style', { template: 'quiet', style: { space: 2.2 } })).toBe('No problems')
    expect(await raw('check_site_style', { style: { colour: 'red' } })).toBe("- style.colour isn't a style setting.")
  })

  it('describes design tokens and checks values', async () => {
    const { client } = await connect()
    const raw = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text
    expect(await raw('design_tokens')).toContain('- --h-accent (color; theme key accent): The brand color')
    expect(JSON.parse(await raw('design_tokens', { find: 'rounder cards' }))[0].name).toBe('--h-radius')
    expect(await raw('design_tokens', { check: { '--h-radius': '12px' } })).toBe('No problems')
    expect(await raw('design_tokens', { check: { '--h-acent': '#0a7' } })).toBe('- --h-acent: isn’t a Hatch token. Did you mean --h-accent?')
  })

  it('makes components that are checked before they are saved', async () => {
    const { client, fs } = await connect()
    const raw = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    expect((await raw('make_component', {})).content[0]!.text).toContain('# Making a component')
    const bad = await raw('save_component', { name: 'quote', content: 'title: Quote\nkeys:\n  text: text\ntemplate: |\n  <p>{{txt}}</p>\n' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('"txt" isn\'t one of this component\'s keys')
    expect(await fs.exists('.hatch/components/quote.yaml')).toBe(false)
    expect((await raw('check_component_file', { name: 'carousel', content: CAROUSEL_COMPONENT })).content[0]!.text).toBe('No problems')
    expect((await raw('check_component_file', { name: 'quote', content: 'title: Quote\ndescripton: x\n' })).content[0]!.text).toContain('Did you mean "description"?')
    expect((await raw('save_component', { name: 'carousel', content: CAROUSEL_COMPONENT })).content[0]!.text).toContain('Saved .hatch/components/carousel.yaml')
    expect(await fs.readText('.hatch/components/carousel.yaml')).toBe(CAROUSEL_COMPONENT)
    // Known from then on, like a built-in one
    expect((await raw('check_component', { name: 'carousel', source: 'label: x\n' })).content[0]!.text).toContain('needs "slides"')
    expect((await raw('components', { names: ['carousel'] })).content[0]!.text).toContain('## carousel: Carousel')
  })

  it('answers questions from the vault', async () => {
    const { call } = await connect()
    const hits = (await call('search_notes', { query: 'solar' })).data
    expect(hits[0].path).toBe('Projects/Cabin.md')
    const note = (await call('read_note', { note: 'Cabin' })).data
    expect(note.properties).toEqual({ status: 'planning' })
    expect(note.links).toEqual(['Welcome'])
    // Each answer says how fresh the note is, so an agent can prefer the newer of two that disagree
    const today = new Date().toISOString().slice(0, 10)
    expect(note.updated).toBe(today)
    expect(note.stale).toBeUndefined()
    expect(hits[0].updated).toBe(today)
    const welcome = (await call('read_note', { note: 'Welcome.md' })).data
    expect(welcome.backlinks).toEqual(['Projects/Cabin.md'])
    expect((await call('list_tags')).data).toEqual({ start: 1 })
  })

  it('files new notes correctly', async () => {
    const { call, fs } = await connect()
    const created = (await call('create_note', { title: 'Well vs rain', folder: 'Projects', content: 'Leaning rain catchment.' })).data
    expect(created.path).toBe('Projects/Well vs rain.md')
    expect(await fs.readText('Projects/Well vs rain.md')).toBe('# Well vs rain\n\nLeaning rain catchment.\n')
    const dup = (await call('create_note', { title: 'Well vs rain', folder: 'Projects', content: 'again' })).data
    expect(dup.path).toBe('Projects/Well vs rain 1.md')
    await call('append_to_note', { note: 'Cabin', content: '- [ ] Call the county' })
    expect(await fs.readText('Projects/Cabin.md')).toBe('---\nstatus: planning\n---\n# Cabin build\n\nSolar on a south slope. See [[Welcome]].\n\n- [ ] Call the county\n')
  })

  it('reports missing notes as errors', async () => {
    const { call } = await connect()
    expect((await call('read_note', { note: 'Nope' })).error).toBe(true)
  })
  it('finds a note by the path it had before it was renamed and moved', async () => {
    const { call } = await connect()
    await call('move_note', { note: 'Projects/Cabin.md', folder: 'Archive', name: 'Lake cabin' })
    const note = (await call('read_note', { note: 'Projects/Cabin.md' })).data
    expect(note.path).toBe('Archive/Lake cabin.md')
    expect(note.moved).toContain('"Archive/Lake cabin.md"')
    expect((await call('append_to_note', { note: 'Projects/Cabin', content: 'More.' })).data.path).toBe('Archive/Lake cabin.md')
    // Another note that only shares the old name doesn't take its place
    await call('create_note', { title: 'Cabin', folder: 'Other' })
    expect((await call('read_note', { note: 'Projects/Cabin.md' })).data.path).toBe('Archive/Lake cabin.md')
  })

  it('never shows agents a note its owner keeps from them (agents: false)', async () => {
    const { call, fs } = await connect(false, { 'Ideas/Rant.md': '---\nagents: false\n---\n# Pricing rant\n\nHalf-baked thoughts on the Cabin. [[Welcome]]\n' })
    expect((await call('search_notes', { query: 'cabin' })).data.filter((h: { related?: string }) => !h.related).map((h: { path: string }) => h.path)).toEqual(['Projects/Cabin.md'])
    expect((await call('list_notes')).data.map((n: { path: string }) => n.path)).not.toContain('Ideas/Rant.md')
    expect((await call('query_notes', { folder: 'Ideas' })).data.total).toBe(0)
    expect((await call('read_note', { note: 'Rant' })).error).toBe(true)
    expect((await call('read_note', { note: 'Ideas/Rant.md' })).error).toBe(true)
    expect((await call('read_note', { note: 'Welcome' })).data.backlinks).toEqual(['Projects/Cabin.md'])
    expect((await call('append_to_note', { note: 'Ideas/Rant.md', content: 'more' })).error).toBe(true)
    expect(await fs.readText('Ideas/Rant.md')).not.toContain('more')
  })

  it('hides write tools in read-only mode', async () => {
    const { client } = await connect(true)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).not.toContain('create_note')
  })
})

describe('keys stay out of the vault', () => {
  // Built at run time so the repo itself holds no key-shaped text
  const gh = 'ghp' + '_' + 'R8kq2LmZ7xT4vN9pW3sY6bC1dF5gH0jK2aQe'
  const pem = [
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW',
    'QyNTUxOQAAACBkZXZrZXlkZXZrZXlkZXZrZXlkZXZrZXlkZXZrZXlkZXZrZXkAAAA',
    '-----END OPENSSH PRIVATE KEY-----',
  ].join('\n')

  it('refuses every write that holds a key, and saves nothing', async () => {
    const { call, fs } = await connect()
    const before = await fs.readText('Welcome.md')
    for (const [tool, args] of [
      ['create_note', { title: 'Deploy', content: `token: ${gh}` }],
      ['create_note', { title: 'Deploy', properties: { token: gh } }],
      ['append_to_note', { note: 'Welcome', content: pem }],
      ['replace_in_note', { note: 'Welcome', find: 'Start here.', replace: `Start here. ${gh}` }],
      ['add_to_section', { note: 'Welcome', heading: 'Keys', content: gh }],
      ['add_to_daily_note', { content: gh }],
    ] as const) {
      const r = await call(tool, args)
      expect(r.error, tool).toBe(true)
      expect(r.data).toMatch(/^Nothing was saved\. This holds a (GitHub token|private key)/)
    }
    expect(await fs.readText('Welcome.md')).toBe(before)
    expect((await fs.list('')).map((e) => e.path).filter((p) => p.startsWith('Deploy') || p.startsWith('Journal'))).toEqual([])
  })

  it('lets placeholders, hashes and talk about keys through', async () => {
    const { call } = await connect()
    const r = await call('append_to_note', {
      note: 'Welcome',
      content: 'Set ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx in .env. Commit 3e9bbee4c1a2. The file starts with -----BEGIN PRIVATE KEY----- and the key lives in 1Password.',
    })
    expect(r.error).toBe(false)
  })
})

describe('search adds related notes', () => {
  it('follows links both ways from the top hits, most linked first, never a hidden note', async () => {
    const { call } = await connect(false, {
      'People/Dana.md': '# Dana\n\nRuns the build. See [[Cabin build decisions]].\n',
      'Cabin build decisions.md': '# Cabin build decisions\n\nMetal roof.\n',
      'Log.md': '# Log\n\nTalked to [[Dana]] about the roof. [[Dana]] again.\n',
      'Draft.md': '---\nagents: false\n---\n# Draft\n\nMy take on [[Dana]].\n',
    })
    const hits = (await call('search_notes', { query: 'runs the build' })).data as { path: string; related?: string }[]
    expect(hits[0]!.path).toBe('People/Dana.md')
    expect(hits.filter((h) => h.related)).toEqual([
      expect.objectContaining({ path: 'Log.md', related: 'links to People/Dana.md' }),
      expect.objectContaining({ path: 'Cabin build decisions.md', related: 'linked from People/Dana.md' }),
    ])
    expect(hits.map((h) => h.path)).not.toContain('Draft.md')
  })

  it('adds nothing to the recent notes an empty search lists', async () => {
    const { call } = await connect()
    expect(((await call('search_notes', { query: '' })).data as { related?: string }[]).some((h) => h.related)).toBe(false)
  })
})

describe('routine tools', () => {
  const ROUTINE =
    'name: Weekly tasks\non:\n  schedule: every monday at 09:00\nsteps:\n  - query:\n      folder: Projects\n    as: open\n  - write:\n      note: Weekly\n      each: open\n      line: "- {{link}}"\n'

  it('checks, saves only what passes, and lists what the vault has', async () => {
    const { client, fs } = await connect()
    const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    expect((await call('check_routine', { id: 'weekly', content: ROUTINE })).content[0]!.text).toBe('No problems')
    const bad = await call('save_routine', { id: 'weekly', content: ROUTINE.replace('every monday at 09:00', 'every 5 minutes') })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toMatch(/^Nothing was saved\. Fix these and save again:\n- A routine runs at most every 15 minutes/)
    expect(await fs.readText('.hatch/routines/weekly.yaml').catch(() => null)).toBeNull()
    expect((await call('save_routine', { id: 'Weekly.yaml', content: ROUTINE })).content[0]!.text).toMatch(/^Saved \.hatch\/routines\/weekly\.yaml\. It runs once the owner approves it/)
    expect(await fs.readText('.hatch/routines/weekly.yaml')).toBe(ROUTINE)
    await fs.writeText('.hatch/routines/daily.yml', ROUTINE)
    expect((await call('save_routine', { id: 'daily', content: ROUTINE })).content[0]!.text).toMatch(/daily\.yml already holds the routine/)
    const guide = (await call('routines')).content[0]!.text
    expect(guide).toMatch(/^# Routines/)
    expect(guide).toContain("## This vault's routines\n- weekly: Weekly tasks")
  })

  it('offers no save read-only', async () => {
    const { client } = await connect(true)
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toContain('check_routine')
    expect(names).not.toContain('save_routine')
  })
})

describe('the find repeat work prompt', () => {
  it('is offered with its look-back window, and only where the agent can write', async () => {
    const { client } = await connect()
    const { prompts } = await client.listPrompts()
    expect(prompts.map((p) => p.name)).toEqual(['find_repeat_work'])
    const r = await client.getPrompt({ name: 'find_repeat_work', arguments: { days: '30' } })
    const first = r.messages[0]!.content as { type: string; text: string }
    expect(first.text).toMatch(/^Look back over what I've asked you to do in the last 30 days/)
    expect(first.text).toContain('Agent friction.md')
    expect(first.text).toMatch(/ask me which to make before you write anything\.$/)
    const ro = await connect(true)
    await expect(ro.client.listPrompts()).rejects.toThrow()
  })
})

describe('agents report friction', () => {
  it('lists each problem once for the owner, and shows it to the next agent', async () => {
    const { call, fs } = await connect()
    expect((await call('vault_guide')).data.friction).toBeUndefined()
    const a = await call('report_friction', { problem: 'No rule for where meeting notes go.', fix: 'A Meetings folder named in AGENTS.md' })
    expect(a.data.path).toBe('Agent friction.md')
    expect((await call('report_friction', { problem: 'no rule for where meeting notes go' })).data.alreadyListed).toBe(true)
    await call('report_friction', { problem: 'Two notes called Cabin' })
    const note = await fs.readText('Agent friction.md')
    expect(note).toMatch(/^# Agent friction\n\nWhat slowed agents down/)
    expect(note.match(/^- \d{4}-\d{2}-\d{2}: .*$/gm)).toEqual([
      expect.stringMatching(/: No rule for where meeting notes go\. Would help: A Meetings folder named in AGENTS\.md\.$/),
      expect.stringMatching(/: Two notes called Cabin\.$/),
    ])
    const { friction } = (await call('vault_guide')).data
    expect(friction).toHaveLength(2)
    expect(friction[1]).toMatch(/Two notes called Cabin/)
  })

  it('leaves the note alone when the owner hides it from agents', async () => {
    const hidden = '---\nagents: false\n---\n# Agent friction\n\n- 2026-12-01: Old.\n'
    const { call, fs } = await connect(false, { 'Agent friction.md': hidden })
    expect((await call('report_friction', { problem: 'Something new' })).error).toBe(true)
    expect(await fs.readText('Agent friction.md')).toBe(hidden)
    expect((await call('vault_guide')).data.friction).toBeUndefined()
  })

  it('is not offered read-only', async () => {
    const { client } = await connect(true)
    expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('report_friction')
  })
})

describe('filing notes the way the vault does', () => {
  async function rich() {
    const fs = new MemoryFileSystem({
      'AGENTS.md': 'Meeting notes go in Meetings/. Always tag them #meeting.\n',
      'Templates/Meeting.md': '---\ntype: meeting\n---\n# {{title}}\n\nDate: {{date}}\n\n## Notes\n\n## Actions\n',
      'Journal/2026-11-27.md': '# Friday\n',
      'Journal/2026-11-26.md': '# Thursday\n',
      'Meetings/Kickoff.md': '---\ntype: meeting\ntags: [meeting]\n---\n# Kickoff\n\n## Notes\n\nScope.\n\n## Actions\n\n- [ ] Draft plan\n\n## Later\n',
      'Projects/Cabin.md': '# Cabin\n\nSee [[Kickoff]] and [[Meetings/Kickoff|the kickoff]].\n',
      '.hatch/plugins/chat/manifest.json': '{"id":"chat"}',
      '.hatch/plugins/chat/AGENTS.md': 'Chat lives in Chat/<channel>/<day>.md.\n',
    })
    const { server } = await createHatchMcpServer({ fs, name: 'Rich' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
      return { error: !!r.isError, data: r.isError ? r.content[0]!.text : JSON.parse(r.content[0]!.text) }
    }
    return { call, fs }
  }

  it('describes the vault, including the owner rules', async () => {
    const { call } = await rich()
    const g = (await call('vault_guide')).data
    expect(g.rules).toMatch(/Meetings\//)
    expect(g.templates).toEqual(['Meeting'])
    expect(g.dailyNotes).toEqual({ folder: 'Journal', format: 'YYYY-MM-DD' })
    expect(g.properties.type.notes).toBe(2)
    expect(g.folders.Meetings).toBe(1)
    // A plugin's own note formats, for agents that can't run it
    expect(g.plugins).toEqual({ chat: 'Chat lives in Chat/<channel>/<day>.md.\n' })
  })

  it('queries notes by their properties', async () => {
    const { call } = await rich()
    const r = (await call('query_notes', { where: [{ property: 'type', value: 'Meeting' }], sort: [{ property: 'path' }] })).data
    expect(r.total).toBe(2)
    expect(r.notes.map((n: { path: string }) => n.path)).toEqual(['Meetings/Kickoff.md', 'Templates/Meeting.md'])
    expect((await call('query_notes', { folder: 'Journal', sort: [{ property: 'date', direction: 'desc' }], limit: 1 })).data.notes[0].date).toBe('2026-11-27')
    expect((await call('query_notes', { tag: 'meeting' })).data.total).toBe(2)
  })

  it('creates from a template with properties and tags', async () => {
    const { call, fs } = await rich()
    const r = (await call('create_note', { title: 'Budget review', folder: 'Meetings', template: 'Meeting', tags: ['meeting'], properties: { attendees: 'Alex' }, content: 'Extra context.' })).data
    const text = await fs.readText(r.path)
    expect(text).toMatch(/^---\ntype: meeting\nattendees: Alex\ntags:\n {2}- meeting\n---\n# Budget review\n\nDate: \d{4}-\d\d-\d\d\n\n## Notes\n\n## Actions\n\nExtra context.\n$/)
    expect((await call('create_note', { title: 'X', template: 'Nope' })).error).toBe(true)
  })

  it('adds to a section, replaces text, and moves notes with their links', async () => {
    const { call, fs } = await rich()
    await call('add_to_section', { note: 'Kickoff', heading: 'Actions', content: '- [ ] Book surveyor' })
    expect(await fs.readText('Meetings/Kickoff.md')).toBe(
      '---\ntype: meeting\ntags: [meeting]\n---\n# Kickoff\n\n## Notes\n\nScope.\n\n## Actions\n\n- [ ] Draft plan\n\n- [ ] Book surveyor\n\n## Later\n',
    )
    expect((await call('replace_in_note', { note: 'Kickoff', find: '- [ ]', replace: '- [x]' })).error).toBe(true)
    await call('replace_in_note', { note: 'Kickoff', find: 'Scope.', replace: 'Scope and budget.' })
    expect(await fs.readText('Meetings/Kickoff.md')).toContain('Scope and budget.')
    const moved = (await call('move_note', { note: 'Kickoff', folder: 'Archive', name: 'Cabin kickoff' })).data
    expect(moved.to).toBe('Archive/Cabin kickoff.md')
    // A link by name stays a name. A link written as a path stays a path, like the app does it
    expect(await fs.readText('Projects/Cabin.md')).toBe('# Cabin\n\nSee [[Cabin kickoff]] and [[Archive/Cabin kickoff|the kickoff]].\n')
  })

  it('moves a note the way the app does: path links stay paths, relative links stay relative, attachments follow', async () => {
    const fs = new MemoryFileSystem({
      'Plans/Roof.md': '# Roof\n\n![](Roof.assets/plan.png) and [home](../Welcome.md)\n',
      'Plans/Roof.assets/plan.png': new Uint8Array([1, 2, 3]),
      'Plans/Index.md': '[Roof](Roof.md), [roof by path](Plans/Roof.md), [[Plans/Roof#Cost]] and [[Roof]]\n',
      'Plans/Board.canvas': JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'Plans/Roof.md', x: 0, y: 0, width: 100, height: 100 }], edges: [] }),
      'Welcome.md': '# Welcome\n',
    })
    const { server } = await createHatchMcpServer({ fs, name: 'Plans' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const r = (await client.callTool({ name: 'move_note', arguments: { note: 'Roof', folder: 'Build/Done' } })) as { content: { text: string }[]; isError?: boolean }
    expect(r.isError).toBeFalsy()
    const out = JSON.parse(r.content[0]!.text)
    expect(out.to).toBe('Build/Done/Roof.md')
    expect(out.linksUpdatedIn.sort()).toEqual(['Build/Done/Roof.md', 'Plans/Board.canvas', 'Plans/Index.md'])
    // Links to it: a Markdown path stays a path from the top, a wikilink path stays a path, a name that is still its own stays a name
    expect(await fs.readText('Plans/Index.md')).toBe('[Roof](../Build/Done/Roof.md), [roof by path](Build/Done/Roof.md), [[Build/Done/Roof#Cost]] and [[Roof]]\n')
    // Its own links to what stayed behind are fixed, and its attachments went with it
    expect(await fs.readText('Build/Done/Roof.md')).toBe('# Roof\n\n![](Roof.assets/plan.png) and [home](../../Welcome.md)\n')
    expect(await fs.readBinary('Build/Done/Roof.assets/plan.png')).toEqual(new Uint8Array([1, 2, 3]))
    expect(JSON.parse(await fs.readText('Plans/Board.canvas')).nodes[0].file).toBe('Build/Done/Roof.md')
  })

  it("appends to the daily note in the vault's journal", async () => {
    const { call, fs } = await rich()
    const r = (await call('add_to_daily_note', { content: '- Called the county', date: '2026-11-27' })).data
    expect(r.path).toBe('Journal/2026-11-27.md')
    expect(await fs.readText('Journal/2026-11-27.md')).toBe('# Friday\n\n- Called the county\n')
    const t = (await call('add_to_daily_note', { content: 'new day', date: '2026-12-01' })).data
    expect(await fs.readText(t.path)).toBe('# Tuesday, Dec 1\n\nnew day\n')
  })

  it('treats a backslash folder like the slash path it joins into', async () => {
    const { call, fs } = await connect()
    const made = await call('create_note', { title: 'Sneaky', folder: 'Notes\\.trash', content: 'x' })
    expect(made.error).toBe(true)
    expect(made.data).toContain('hidden')
    const moved = await call('move_note', { note: 'Welcome', folder: 'Notes\\.trash' })
    expect(moved.error).toBe(true)
    expect(moved.data).toContain('hidden')
    expect(await fs.exists('Welcome.md')).toBe(true)
    expect((await fs.list()).some((f) => f.path.includes('.trash'))).toBe(false)
  })
})

describe('hatch mcp on a team wiki', () => {
  it('adds the wiki tools when the vault is a wiki, and they write drafts by the agent', async () => {
    const { starterWiki } = await import('@hatch/wiki-model')
    const fs = new MemoryFileSystem(starterWiki())
    const { server } = await createHatchMcpServer({ fs, name: 'Wiki' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['wiki_overview', 'wiki_search', 'wiki_read_page', 'wiki_create_page', 'wiki_edit_page', 'wiki_comment']))
    const r = (await client.callTool({ name: 'wiki_create_page', arguments: { parent: 'Engineering', title: 'Caching' } })) as { content: { text: string }[] }
    expect(JSON.parse(r.content[0]!.text)).toEqual({ path: 'Engineering/Caching.md', draft: true })
    expect(await fs.readText('Engineering/Caching.md')).toContain('createdBy: Agent')
    const bad = (await client.callTool({ name: 'wiki_read_page', arguments: { path: 'Nope' } })) as { isError?: boolean }
    expect(bad.isError).toBe(true)
    // Read-only: only the reading tools
    const ro = await createHatchMcpServer({ fs: new MemoryFileSystem(starterWiki()), name: 'Wiki', readOnly: true })
    const [c, d] = InMemoryTransport.createLinkedPair()
    const client2 = new Client({ name: 'test', version: '0' })
    await Promise.all([ro.server.connect(c), client2.connect(d)])
    const roNames = (await client2.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith('wiki_'))
    expect(roNames.sort()).toEqual(['wiki_overview', 'wiki_read_page', 'wiki_search'])
  })

  it('keeps wiki pages marked agents: false out of the wiki tools', async () => {
    const { starterWiki } = await import('@hatch/wiki-model')
    const files = starterWiki()
    const page = Object.keys(files).find((p) => p.startsWith('Engineering/') && p.endsWith('.md'))!
    files[page] = `---\nagents: false\n---\n${files[page]!.replace(/^---\n[\s\S]*?\n---\n/, '')}`
    const { server } = await createHatchMcpServer({ fs: new MemoryFileSystem(files), name: 'Wiki' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'test', version: '0' })
    await Promise.all([server.connect(a), client.connect(b)])
    const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean }
    expect((await call('wiki_read_page', { path: page })).isError).toBe(true)
    expect((await call('wiki_overview', { depth: 4 })).content[0]!.text).not.toContain(page)
  })
})
