/**
 * Chat is plain notes too, one per channel per day, so it syncs, backs up,
 * searches and reads like everything else, and an agent can follow it:
 *
 *   Chat/general/2026-12-04.md
 *
 *   ###### Alex · 14:02 ^m-3k2j9a
 *
 *   Shipping the footer fix today, see [[Fix the footer]].
 *
 * A thread is a note of its own next to the day, named by the message it
 * answers: Chat/general/Threads/m-3k2j9a.md, in the same format.
 */
export const CHAT = 'Chat'
export const THREADS = 'Threads'

export interface Message {
  id: string
  author: string
  /** HH:MM as written (the day comes from the file) */
  time: string
  /** YYYY-MM-DD */
  day: string
  body: string
}

const HEADER = /^###### (.+?) · (\d{1,2}:\d{2}(?::\d{2})?)(?: \^(m-[a-z0-9]+))?[ \t]*$/

/** A body line that would read as a message header is escaped */
const escapeLine = (l: string) => (/^\\*###### /.test(l) ? `\\${l}` : l)
const unescapeLine = (l: string) => (/^\\+###### /.test(l) ? l.slice(1) : l)

export function parseMessages(text: string, day: string): Message[] {
  const out: Message[] = []
  let cur: Message | null = null
  let lines: string[] = []
  let n = 0
  const flush = () => {
    if (cur) out.push({ ...cur, body: lines.join('\n').trim() })
    lines = []
  }
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = HEADER.exec(line)
    if (m) {
      flush()
      // A message written by hand without an id still gets a stable one: its place in the day
      cur = { id: m[3] ?? `m-${day.replace(/-/g, '')}${n}`, author: m[1]!.trim(), time: m[2]!, day, body: '' }
      n++
    } else if (cur) lines.push(unescapeLine(line))
  }
  flush()
  return out
}

export function formatMessage(m: Pick<Message, 'id' | 'author' | 'time' | 'body'>): string {
  const author =
    m.author
      .replace(/[\r\n]+/g, ' ')
      .replace(/ · /g, ' - ')
      .trim() || 'Someone'
  const body = m.body.replace(/\r\n/g, '\n').trim().split('\n').map(escapeLine).join('\n')
  return `###### ${author} · ${m.time} ^${m.id}\n\n${body}\n`
}

/** The day's note with one more message at the end */
export function appendMessage(text: string, m: Pick<Message, 'id' | 'author' | 'time' | 'body'>): string {
  const base = text.replace(/\s*$/, '')
  return `${base ? `${base}\n\n` : ''}${formatMessage(m)}`
}

/**
 * The day's note with one message's body replaced, or removed when body is
 * null. Every other line stays exactly as written, line endings included.
 */
export function replaceMessage(text: string, day: string, id: string, body: string | null): string | null {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const starts: { at: number; id: string }[] = []
  let n = 0
  lines.forEach((l, i) => {
    const m = HEADER.exec(l)
    if (m) {
      starts.push({ at: i, id: m[3] ?? `m-${day.replace(/-/g, '')}${n}` })
      n++
    }
  })
  const k = starts.findIndex((s) => s.id === id)
  if (k < 0) return null
  const from = starts[k]!.at
  const next = starts[k + 1]?.at
  // The message runs to the next header, less the blank lines before it, which stay
  let to = next ?? lines.length
  while (to > from + 1 && lines[to - 1]!.trim() === '') to--
  const head = HEADER.exec(lines[from]!)!
  if (body === null) {
    // Its blank lines after it go too, so the gap between the others stays as it was
    if (next !== undefined) return [...lines.slice(0, from), ...lines.slice(next)].join(eol)
    // The last one: the blank lines before it go, and the note keeps ending the way it did
    let start = from
    while (start > 0 && lines[start - 1]!.trim() === '') start--
    const ending = lines.at(-1) === '' ? [''] : []
    return [...lines.slice(0, start), ...ending].join(eol)
  }
  const replacement = formatMessage({ id, author: head[1]!, time: head[2]!, body }).replace(/\n$/, '').split('\n')
  return [...lines.slice(0, from), ...replacement, ...lines.slice(to)].join(eol)
}

export const newMessageId = (rand: () => number = Math.random) =>
  `m-${Date.now().toString(36).slice(-5)}${Math.floor(rand() * 36 ** 3)
    .toString(36)
    .padStart(3, '0')}`

export const dayPath = (channel: string, day: string) => `${CHAT}/${channel}/${day}.md`
export const threadPath = (channel: string, id: string) => `${CHAT}/${channel}/${THREADS}/${id}.md`

/** The channel and day of a chat day note, or null */
export function dayOf(path: string): { channel: string; day: string } | null {
  const m = /^Chat\/([^/]+)\/(\d{4}-\d{2}-\d{2})\.md$/.exec(path)
  return m ? { channel: m[1]!, day: m[2]! } : null
}

export function threadOf(path: string): { channel: string; id: string } | null {
  const m = /^Chat\/([^/]+)\/Threads\/(m-[a-z0-9]+)\.md$/.exec(path)
  return m ? { channel: m[1]!, id: m[2]! } : null
}

/** "@Sam" mentions in a message, by the names that are on the team */
export function mentions(body: string, members: readonly string[]): string[] {
  const out = new Set<string>()
  for (const name of members) {
    const re = new RegExp(`(^|[^\\w@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'i')
    if (re.test(body)) out.add(name)
  }
  return [...out]
}
