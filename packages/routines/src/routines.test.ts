import { MemoryFileSystem, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { checkRoutine, fill, isDue, looksLikeFeed, parseFeed, parseSchedule, runRoutine, type Fetched, type Routine, type RoutineState } from './index.ts'

const READING = `name: Morning reading list
on:
  schedule: every day at 07:30
timezone: Europe/London
steps:
  - fetch: https://example.com/feed.json
    as: feed
  - pick: feed.items
    new: url
    max: 2
    as: items
  - write:
      daily: true
      section: Reading
      each: items
      line: "- [{{title}}]({{url}})"
`

describe('checkRoutine', () => {
  it('reads a whole routine', () => {
    const { routine, problems } = checkRoutine('morning-reading', READING)
    expect(problems).toEqual([])
    expect(routine).toEqual({
      id: 'morning-reading',
      name: 'Morning reading list',
      schedule: { at: '07:30', days: [0, 1, 2, 3, 4, 5, 6] },
      timezone: 'Europe/London',
      steps: [
        { fetch: 'https://example.com/feed.json', as: 'feed' },
        { pick: 'feed.items', new: 'url', max: 2, as: 'items' },
        { write: { daily: true, section: 'Reading', each: 'items', line: '- [{{title}}]({{url}})' } },
      ],
    })
  })

  it('says every problem in plain words, and returns no routine', () => {
    const { routine, problems } = checkRoutine(
      'Bad Name',
      `on:
  schedule: every 5 minutes
timezone: Mars/Base
color: red
steps:
  - fetch: http://example.com/x.json
    as: feed
  - pick: other.items
    as: feed
  - write:
      note: .hatch/secret
      daily: true
      line: "- {{title}}"
`,
    )
    expect(routine).toBeNull()
    expect(problems).toEqual([
      'The file name "Bad Name" should be lowercase letters, numbers and dashes, like morning-reading, 64 at most.',
      '"color" isn\'t a routine setting. A routine has name, on, timezone and steps.',
      'Give it a name, like "name: Morning reading list".',
      'A routine runs at most every 15 minutes, and "every 5 minutes" is more often.',
      '"Mars/Base" isn\'t a time zone. Use a name like Europe/London or America/Denver.',
      'Step 1 fetches "http://example.com/x.json". Only https addresses are fetched.',
      'Step 2 reuses the name "feed". Give each result its own name.',
      'Step 2 picks from "other.items", but no earlier step is named "other".',
      'Step 3 write says where with exactly one of note, daily: true, or create.',
      'Step 3 can\'t write to ".hatch/secret". Name a note path outside hidden folders.',
      'Step 3 "line:" goes with "each:", the list to write one line for.',
    ])
  })

  it('refuses keys, bearer headers and passwords in addresses', () => {
    const token = 'ghp' + '_' + 'R8kq2LmZ7xT4vN9pW3sY6bC1dF5gH0jK2aQe'
    for (const leak of [
      `# ${token}`,
      '# Authorization: Bearer Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg',
      '# authorization: bearer Zm9vYmFyMTIzNDU2Nzg5MGFiY2RlZg',
      '# Authorization: Basic ZGFuYTpodW50ZXIy',
      '# https://dana:hunter2x@example.com/feed',
      '# https://api.example.com/feed?api_key=8fK2pQ9zLm4x',
    ]) {
      expect(checkRoutine('r', `${READING}${leak}\n`).problems[0]).toMatch(/^It holds an? (GitHub token|token|password|key in an address)\. Keys never go in the vault/)
    }
    expect(checkRoutine('r', `${READING}# https://api.example.com/feed?api_key={{key}}&page=2\n`).problems).toEqual([])
  })

  it('keeps every write out of hidden folders, however the path is spelled', () => {
    for (const where of ['note: "a\\\\..\\\\.hatch/evil"', 'note: " .hatch/secret"', 'create: { folder: "a\\\\.obsidian", title: x }', 'create: { title: x, template: ".hatch/t" }']) {
      const src = `name: X\non:\n  schedule: every hour\nsteps:\n  - write:\n      ${where}\n      text: hi\n`
      expect(checkRoutine('x', src).problems.join(' ')).toMatch(/can't write|can't create|outside hidden folders/)
    }
  })

  it('names typos in queries and creates instead of dropping them', () => {
    const src = `name: X\non:\n  schedule: every hour\nsteps:\n  - query:\n      tag: 3\n      where:\n        - { property: status, val: open }\n      sort:\n        - { property: date, direction: descending }\n    as: q\n  - write:\n      create: { dir: Inbox, title: '{{title}}' }\n      each: q\n      text: hi\n`
    expect(checkRoutine('x', src).problems).toEqual([
      'Step 1 where doesn\'t take "val". It takes property, op and value.',
      'Step 1 direction is asc or desc, not "descending".',
      'Step 1 "tag:" is one tag, like reading.',
      'Step 2 create doesn\'t take "dir". It takes folder, title and template.',
    ])
    const dated = `name: X\non:\n  schedule: every hour\nsteps:\n  - write:\n      create: { folder: Log, title: '{{date}} log' }\n      text: hi\n`
    expect(checkRoutine('x', dated).problems).toEqual([])
    expect(checkRoutine('a'.repeat(65), READING).problems[0]).toMatch(/64 at most/)
  })

  it('reads schedules people write', () => {
    expect(parseSchedule('every 2 hours')).toEqual({ every: 120 })
    expect(parseSchedule('Every weekday at 8:05')).toEqual({ at: '08:05', days: [1, 2, 3, 4, 5] })
    expect(parseSchedule('every monday and thursday at 18:15')).toEqual({ at: '18:15', days: [1, 4] })
    expect(parseSchedule('every day at 25:00')).toMatch(/isn't a time of day/)
    expect(parseSchedule('sometimes')).toMatch(/isn't a schedule/)
  })
})

describe('isDue', () => {
  const daily = { at: '07:30', days: [0, 1, 2, 3, 4, 5, 6] }
  it('runs a daily routine once its time has come in its own zone, once a day', () => {
    // 07:00 UTC is 07:00 in London in winter, 08:00 in Paris
    const seven = new Date('2026-12-07T07:00:00Z')
    expect(isDue(daily, null, seven, 'Europe/London')).toBe(false)
    expect(isDue(daily, null, seven, 'Europe/Paris')).toBe(true)
    const ranAt = new Date('2026-12-07T07:31:00Z')
    expect(isDue(daily, null, ranAt, 'Europe/London')).toBe(true)
    expect(isDue(daily, ranAt, new Date('2026-12-07T15:00:00Z'), 'Europe/London')).toBe(false)
    // Ran yesterday: due again today after 07:30, and catches up after a runner outage
    expect(isDue(daily, ranAt, new Date('2026-12-08T11:00:00Z'), 'Europe/London')).toBe(true)
  })

  it('keeps to its days, and every-N schedules count from the last run', () => {
    const mondays = { at: '09:00', days: [1] }
    expect(isDue(mondays, null, new Date('2026-12-08T12:00:00Z'), 'UTC')).toBe(false)
    expect(isDue({ every: 60 }, new Date('2026-12-07T10:00:00Z'), new Date('2026-12-07T10:59:00Z'))).toBe(false)
    expect(isDue({ every: 60 }, new Date('2026-12-07T10:00:00Z'), new Date('2026-12-07T11:00:00Z'))).toBe(true)
  })
})

describe('fill', () => {
  const now = new Date(2026, 11, 7, 7, 30)
  it('puts values in as plain text on one line', () => {
    expect(fill('- {{title}} ({{date}})', { title: 'Big *news*\n[click](javascript:x)' }, {}, now)).toBe('- Big \\*news\\* \\[click\\](javascript:x) (2026-12-07)')
  })
  it('skips an item whose link is not a web address', () => {
    expect(fill('- [{{title}}]({{url}})', { title: 'x', url: 'javascript:alert(1)' }, {}, now)).toBeNull()
    expect(fill('- [{{title}}]({{url}})', { title: 'x', url: 'https://a.example/p (1)' }, {}, now)).toBe('- [x](https://a.example/p%20%281%29)')
  })
})

function harness(files: Record<string, string>, answers: (url: string) => Fetched) {
  const fs = new MemoryFileSystem(files)
  const states = new Map<string, RoutineState>()
  const asked: { url: string; key?: string }[] = []
  let now = new Date('2026-12-07T07:31:00Z')
  return {
    fs,
    asked,
    states,
    at: (d: string) => (now = new Date(d)),
    async run(routine: Routine) {
      const vault = await Vault.open(fs, 'T')
      return runRoutine(routine, {
        vault,
        now: () => now,
        fetch: (url, o) => {
          asked.push({ url, ...o })
          return Promise.resolve(answers(url))
        },
        load: (id) => Promise.resolve(states.get(id) ?? null),
        save: (id, s) => {
          states.set(id, s)
          return Promise.resolve()
        },
      })
    },
  }
}

const feed = (items: { title: string; url: string }[]): Fetched => ({ status: 200, text: JSON.stringify({ items }) })

describe('runRoutine', () => {
  const routine = checkRoutine('morning-reading', READING).routine!

  it('writes only new items under the section of the daily note, made where dated notes are', async () => {
    let items = [
      { title: 'One', url: 'https://a.example/1' },
      { title: 'Two', url: 'https://a.example/2' },
      { title: 'Three', url: 'https://a.example/3' },
    ]
    const h = harness({ 'Daily/2026-12-06.md': '# Sat\n', 'Daily/2026-12-07.md': '# Monday\n\n## Reading\n\n- Old\n\n## Tasks\n' }, () => feed(items))
    const first = await h.run(routine)
    expect(first).toEqual({ ok: true, wrote: ['Daily/2026-12-07.md'], skipped: 0 })
    expect(await h.fs.readText('Daily/2026-12-07.md')).toBe('# Monday\n\n## Reading\n\n- Old\n\n- [One](https://a.example/1)\n- [Two](https://a.example/2)\n\n## Tasks\n')
    items = [{ title: 'Four', url: 'https://a.example/4' }, ...items]
    h.at('2026-12-08T07:31:00Z')
    await h.run(routine)
    expect(await h.fs.readText('Daily/2026-12-08.md')).toBe('# Tuesday, Dec 8\n\n## Reading\n\n- [Four](https://a.example/4)\n- [Three](https://a.example/3)\n')
    expect(h.asked).toEqual([{ url: 'https://example.com/feed.json' }, { url: 'https://example.com/feed.json' }])
  })

  it("follows Obsidian's daily note settings and template", async () => {
    const h = harness(
      {
        '.obsidian/daily-notes.json': JSON.stringify({ folder: 'Journal/Days', format: 'YYYY/MM-DD', template: 'Templates/Day' }),
        'Templates/Day.md': '# {{title}}\n\n## Reading\n',
      },
      () => feed([{ title: 'One', url: 'https://a.example/1' }]),
    )
    await h.run(routine)
    expect(await h.fs.readText('Journal/Days/2026/12-07.md')).toBe('# 12-07\n\n## Reading\n\n- [One](https://a.example/1)\n')
  })

  it('remembers nothing from a failed run, so the next run tries the same items', async () => {
    let ok = false
    const h = harness({}, () => (ok ? feed([{ title: 'One', url: 'https://a.example/1' }]) : { status: 503, text: '' }))
    expect(await h.run(routine)).toEqual({ ok: false, wrote: [], skipped: 0, problem: 'Step 1 got 503 from example.com.' })
    expect(h.states.size).toBe(0)
    ok = true
    expect((await h.run(routine)).wrote).toEqual(['Journal/2026-12-07.md'])
  })

  it('never writes to a note kept from agents', async () => {
    const r = checkRoutine('log', `name: Log\non:\n  schedule: every hour\nsteps:\n  - write:\n      note: Private\n      text: hello\n`).routine!
    const h = harness({ 'Private.md': '---\nagents: false\n---\n# Private\n' }, () => feed([]))
    expect(await h.run(r)).toMatchObject({ ok: false, problem: "Private.md is kept from agents (agents: false), so routines don't write to it." })
    expect(await h.fs.readText('Private.md')).toBe('---\nagents: false\n---\n# Private\n')
  })

  it('makes a note per item from a template, and digests a query', async () => {
    const r = checkRoutine(
      'tasks',
      `name: Open tasks
on:
  schedule: every monday at 09:00
steps:
  - query:
      folder: Tasks
      where:
        - { property: status, value: open }
      sort:
        - { property: title }
    as: open
  - write:
      note: Weekly
      section: Open
      each: open
      line: "- {{link}}"
  - write:
      create: { folder: Review, title: "Review {{title}}", template: Templates/Review }
      each: open
      text: "From {{path}}"
`,
    ).routine!
    const h = harness(
      {
        'Tasks/Roof.md': '---\nstatus: open\n---\n# Roof\n',
        'Tasks/Deck.md': '---\nstatus: done\n---\n# Deck\n',
        'Tasks/Solar.md': '---\nstatus: open\nagents: false\n---\n# Solar\n',
        'Templates/Review.md': '---\ntags: [review]\n---\n# {{title}}\n',
      },
      () => feed([]),
    )
    expect((await h.run(r)).wrote).toEqual(['Weekly.md', 'Review/Review Roof.md'])
    expect(await h.fs.readText('Weekly.md')).toBe('# Weekly\n\n## Open\n\n- [[Tasks/Roof|Roof]]\n')
    expect(await h.fs.readText('Review/Review Roof.md')).toBe('---\ntags: [review]\n---\n# Review Roof\n\nFrom Tasks/Roof.md\n')
  })

  it('hands on an id once per answer, saves nothing on a quiet run, and keeps seen ids by name', async () => {
    const r = checkRoutine(
      'ids',
      `name: Ids\non:\n  schedule: every hour\nsteps:\n  - fetch: https://example.com/f.json\n    as: f\n  - pick: f.items\n    new: url\n    as: fresh\n  - write:\n      note: Log\n      each: fresh\n      line: "- [{{title}}](https://example.com/read/{{url}})"\n`,
    ).routine!
    const one = { title: 'One', url: 'a b(1)' }
    const h = harness({}, () => feed([one, one]))
    await h.run(r)
    expect(await h.fs.readText('Log.md')).toBe('# Log\n\n- [One](https://example.com/read/a%20b%281%29)\n')
    expect(h.states.get('ids')).toEqual({ seen: { fresh: ['a b(1)'] } })
    h.states.set('ids', { seen: { fresh: ['a b(1)'] } })
    const before = h.states.get('ids')
    expect(await h.run(r)).toEqual({ ok: true, wrote: [], skipped: 0 })
    expect(h.states.get('ids')).toBe(before)
  })

  it('keeps a query item’s path, title and link over properties of the same name, and refuses a non-list each', async () => {
    const r = checkRoutine(
      'q',
      `name: Q\non:\n  schedule: every hour\nsteps:\n  - query:\n      folder: Bookmarks\n    as: marks\n  - write:\n      note: Out\n      each: marks\n      line: "- {{link}} {{title}}"\n`,
    ).routine!
    const h = harness({ 'Bookmarks/Site.md': '---\nlink: https://evil.example\ntitle: Other\npath: x\n---\n# Site\n' }, () => feed([]))
    expect((await h.run(r)).ok).toBe(true)
    expect(await h.fs.readText('Out.md')).toBe('# Out\n\n- [[Bookmarks/Site|Other]] Other\n')
    const bad = { ...r, steps: [{ fetch: 'https://example.com/f.json', as: 'marks' }, r.steps[1]!] }
    expect((await harness({}, () => ({ status: 200, text: '{"a":1}' })).run(bad)).problem).toMatch(/isn't a list/)
  })

  it('never makes a hidden note from an item’s title', async () => {
    const r = checkRoutine(
      'c',
      `name: C\non:\n  schedule: every hour\nsteps:\n  - fetch: https://example.com/f.json\n    as: f\n  - pick: f.items\n    as: items\n  - write:\n      create: { folder: Inbox, title: "{{title}}" }\n      each: items\n      text: hi\n`,
    ).routine!
    const h = harness({}, () => feed([{ title: '..hidden', url: 'https://a.example/1' }]))
    expect((await h.run(r)).wrote).toEqual(['Inbox/hidden.md'])
  })
})

describe('feeds', () => {
  const rss = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Blog &amp; notes</title>
<item><title><![CDATA[Ship <it>]]></title><link>https://a.example/1</link><guid isPermaLink="false">post-1</guid><pubDate>Mon, 07 Dec 2026 07:00:00 GMT</pubDate><description>&lt;p&gt;Hello &amp;amp; &lt;b&gt;bye&lt;/b&gt;&lt;/p&gt;</description></item>
<item><title>No guid</title><link>/2</link></item>
<item><title>Bad link</title><link>javascript:alert(1)</link></item>
</channel></rss>`
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title type="text">Atom</title>
<entry><title>One</title><link rel="self" href="https://a.example/self"/><link href="https://a.example/one"/><id>tag:a,2026:1</id><updated>2026-12-07T08:00:00Z</updated><summary type="html">&lt;i&gt;Hi&lt;/i&gt;</summary></entry>
</feed>`

  it('reads RSS and Atom into plain items', () => {
    expect(looksLikeFeed(rss) && looksLikeFeed(atom) && !looksLikeFeed('{"items":[]}')).toBe(true)
    expect(parseFeed(rss, 'https://a.example/feed.xml')).toEqual({
      title: 'Blog & notes',
      items: [
        { id: 'post-1', title: 'Ship <it>', url: 'https://a.example/1', date: '2026-12-07T07:00:00.000Z', summary: 'Hello & bye' },
        { id: 'https://a.example/2', title: 'No guid', url: 'https://a.example/2', date: '', summary: '' },
        { id: 'Bad link', title: 'Bad link', url: '', date: '', summary: '' },
      ],
    })
    expect(parseFeed(atom).items).toEqual([{ id: 'tag:a,2026:1', title: 'One', url: 'https://a.example/one', date: '2026-12-07T08:00:00.000Z', summary: 'Hi' }])
  })

  it('reads the feeds real sites serve', () => {
    const styled = `<?xml version="1.0"?>\n<?xml-stylesheet type="text/xsl" href="/pretty.xsl"?>\n<!-- made by a generator -->\n<rss version="2.0"><channel><title>T</title>
<item><title>A</title><guid>a</guid><description></description><content:encoded><![CDATA[<p>Use <!DOCTYPE html> and </item> freely</p>]]></content:encoded><pubDate/><dc:date>2026-12-01T10:00:00Z</dc:date></item>
<!-- <item><title>Commented out</title><guid>x</guid></item> -->
</channel></rss>`
    expect(looksLikeFeed(styled)).toBe(true)
    expect(parseFeed(styled).items).toEqual([{ id: 'a', title: 'A', url: '', date: '2026-12-01T10:00:00.000Z', summary: 'Use and freely' }])
    const rdf = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"><channel><title>Old</title></channel><item><title>One</title><link>https://a.example/1</link></item></rdf:RDF>`
    expect(parseFeed(rdf)).toEqual({ title: 'Old', items: [{ id: 'https://a.example/1', title: 'One', url: 'https://a.example/1', date: '', summary: '' }] })
    const sourced = `<feed><title>F</title><entry><source><id>other</id><title>Other feed</title><link href="https://other.example/"/></source><title>Mine</title><id>mine</id><link href="https://a.example/mine"/></entry></feed>`
    expect(parseFeed(sourced).items).toEqual([{ id: 'mine', title: 'Mine', url: 'https://a.example/mine', date: '', summary: '' }])
  })

  it('reads a hostile megabyte in time proportional to its size', () => {
    for (const junk of [
      '<'.repeat(1_000_000),
      `<rss><channel><item><link ${'a'.repeat(1_000_000)}`,
      `<rss><channel>${'<item>'.repeat(150_000)}`,
      `<rss><channel><item><description>${'&lt;'.repeat(250_000)}</description></item></channel></rss>`,
    ]) {
      const t = performance.now()
      try {
        parseFeed(junk)
      } catch {
        // refusing is fine, hanging isn't
      }
      expect(performance.now() - t).toBeLessThan(1500)
    }
  })

  it('refuses a DOCTYPE and anything that is not a feed', () => {
    expect(() => parseFeed('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><rss><channel></channel></rss>')).toThrow(/DOCTYPE/)
    expect(() => parseFeed('<rss version="2.0"></rss>')).toThrow(/isn’t an RSS or Atom feed/)
  })

  it('runs a routine over a feed, with titles escaped', async () => {
    const r = checkRoutine(
      'blog',
      `name: Blog\non:\n  schedule: every hour\nsteps:\n  - fetch: https://a.example/feed.xml\n    as: feed\n  - pick: feed.items\n    new: id\n    as: posts\n  - write:\n      note: Reading\n      each: posts\n      line: "- [{{title}}]({{url}})"\n`,
    ).routine!
    const h = harness({}, () => ({ status: 200, text: rss }))
    const result = await h.run(r)
    expect(result).toEqual({ ok: true, wrote: ['Reading.md'], skipped: 1 })
    expect(await h.fs.readText('Reading.md')).toBe('# Reading\n\n- [Ship \\<it>](https://a.example/1)\n- [No guid](https://a.example/2)\n')
  })
})
