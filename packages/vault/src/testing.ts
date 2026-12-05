/**
 * Vaults for tests and benchmarks, made from a seed so every run gets the
 * same notes:
 *
 *   const { vault } = await testVault({ notes: 2000, links: 5, properties: true })
 *   const { vault } = await testVault({ files: { 'A.md': note({ title: 'A', props: { due: '2024-05-01' } }) } })
 *
 * Generated notes live in `Area N/Topic M/Note I.md`, link to each other by
 * name, carry tags from a small pool, and can have properties, tasks, daily
 * notes, pictures and Obsidian's config. Hand-written `files` are added last
 * and win over generated ones. Imported from `@hatch/vault/testing`, so none
 * of it ships in the app.
 */
import { type Frontmatter, stringifyFrontmatter } from '@hatch/markdown'
import { MemoryFileSystem } from './fs.ts'
import { Vault } from './vault.ts'

export interface TestVaultOptions {
  /** Generated notes (default 0) */
  notes?: number
  /** Same seed, same vault (default 1) */
  seed?: number
  /** Top-level folders, each with a few topics inside (default 10) */
  folders?: number
  /** Wikilinks per note, to other generated notes (default 3) */
  links?: number
  /** Size of the tag pool (default 12). 0 for no tags */
  tags?: number
  /** Words of body text per note (default 40) */
  words?: number
  /** status, priority, due, estimate and done on each note */
  properties?: boolean
  /** Task lines per note (default 0) */
  tasks?: number
  /** Daily notes in Journal/, one a day back from `today` */
  daily?: number
  /** Small PNGs in Attachments/, embedded by the first notes */
  pictures?: number
  /** Write .obsidian/app.json and types.json for the properties */
  obsidian?: boolean
  /** The day daily notes count back from, YYYY-MM-DD (default 2026-01-31) */
  today?: string
  /** Hand-written files, added last */
  files?: Record<string, string | Uint8Array>
}

const WORDS =
  'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu cabin roof budget plan garden river meeting draft review launch'.split(
    ' ',
  )
const STATUSES = ['Backlog', 'Doing', 'Review', 'Done']

/** A tiny PNG (1x1, transparent): real enough to decode */
export const TINY_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

/** mulberry32: small, fast, and the same everywhere */
function random(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]! }
}

/** A note's Markdown: properties, a title, then the body */
export function note({ title, props, tags, body = '' }: { title?: string; props?: Frontmatter; tags?: string[]; body?: string }): string {
  const fm: Frontmatter = { ...props, ...(tags?.length ? { tags } : {}) }
  const head = Object.keys(fm).length ? stringifyFrontmatter(fm) : ''
  return `${head}${title ? `# ${title}\n\n` : ''}${body}${body && !body.endsWith('\n') ? '\n' : ''}`
}

/** The path of generated note i */
export const notePath = (i: number, folders = 10) => `Area ${i % folders}/Topic ${i % 7}/Note ${i}.md`

const day = (today: string, back: number) => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10)

/** The files of a test vault, to hand to a file system of your own */
export function testVaultFiles(o: TestVaultOptions = {}): Record<string, string | Uint8Array> {
  const { notes = 0, seed = 1, folders = 10, links = 3, tags = 12, words = 40, properties = false, tasks = 0, daily = 0, pictures = 0, obsidian = false, today = '2026-01-31' } = o
  const r = random(seed)
  const out: Record<string, string | Uint8Array> = {}
  const pool = WORDS.slice(0, Math.min(tags, WORDS.length))
  for (let p = 0; p < pictures; p++) out[`Attachments/Picture ${p}.png`] = TINY_PNG
  for (let i = 0; i < notes; i++) {
    const text = Array.from({ length: words }, () => r.pick(WORDS)).join(' ')
    const linked = notes > 1 ? Array.from({ length: links }, () => `[[Note ${(i + 1 + r.int(notes - 1)) % notes}]]`).join(' ') : ''
    const todo = Array.from({ length: tasks }, (_, t) => `- [${r.next() < 0.3 ? 'x' : ' '}] ${r.pick(WORDS)} task ${t}`).join('\n')
    const picture = i < pictures ? `![[Picture ${i}.png]]\n\n` : ''
    const props: Frontmatter = properties ? { status: r.pick(STATUSES), priority: 1 + r.int(3), due: day(today, r.int(60) - 30), estimate: Math.round(r.next() * 80) / 10, done: r.next() < 0.25 } : {}
    out[notePath(i, folders)] = note({
      title: `Note ${i}`,
      props,
      tags: pool.length ? [pool[i % pool.length]!] : undefined,
      body: [`${text} ${linked}`.trim(), picture.trim(), todo, pool.length ? `#${r.pick(pool)}` : ''].filter(Boolean).join('\n\n'),
    })
  }
  for (let d = 0; d < daily; d++) {
    const date = day(today, d)
    out[`Journal/${date}.md`] = note({ body: `${r.pick(WORDS)} ${r.pick(WORDS)}${notes ? ` [[Note ${r.int(notes)}]]` : ''}\n\n- [ ] ${r.pick(WORDS)}` })
  }
  if (obsidian) {
    out['.obsidian/app.json'] = '{}\n'
    out['.obsidian/types.json'] = `${JSON.stringify({ types: properties ? { status: 'text', priority: 'number', due: 'date', estimate: 'number', done: 'checkbox' } : {} }, null, 2)}\n`
  }
  return { ...out, ...o.files }
}

/** A vault in memory, opened and indexed */
export async function testVault(o: TestVaultOptions = {}): Promise<{ vault: Vault; fs: MemoryFileSystem; files: Record<string, string | Uint8Array> }> {
  const files = testVaultFiles(o)
  const fs = new MemoryFileSystem(files)
  return { vault: await Vault.open(fs, 'Test'), fs, files }
}
