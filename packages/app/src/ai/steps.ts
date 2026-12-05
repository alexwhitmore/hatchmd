import type { ChatItem } from './conversations.ts'

type Tool = Extract<ChatItem, { kind: 'tool' }>
type Thinking = Extract<ChatItem, { kind: 'thinking' }>
export type Step = Tool | Thinking

/** How the conversation is drawn: one item, or a run of steps folded into one line */
export type Block = { kind: 'item'; item: ChatItem } | { kind: 'steps'; id: string; steps: Step[] }

const PROPOSALS = new Set(['propose_edit', 'propose_note', 'propose_component'])

/** A proposed change is drawn as its card. Only a failed proposal keeps its row */
export const hiddenTool = (it: Tool) => PROPOSALS.has(it.name) && it.status !== 'failed'

/**
 * Lays out the items. Steps in a row (tool calls, with any thinking between
 * them) fold into one line once there are two or more tool calls. Text, a
 * question breaks the run. One step stays a row of its own. A change to accept goes at
 * the end of its turn, under the answer: text still coming in grows above it, so following
 * the end of the conversation never moves its Accept button.
 */
export function layout(items: ChatItem[]): Block[] {
  const out: Block[] = []
  let run: Step[] = []
  const flush = () => {
    const tools = run.filter((s) => s.kind === 'tool').length
    if (tools >= 2) out.push({ kind: 'steps', id: run[0]!.id, steps: run })
    else for (const s of run) out.push({ kind: 'item', item: s })
    run = []
  }
  for (const it of changesLast(items)) {
    if (it.kind === 'tool' && hiddenTool(it)) continue
    if (it.kind === 'tool' || it.kind === 'thinking') run.push(it)
    else {
      flush()
      out.push({ kind: 'item', item: it })
    }
  }
  flush()
  return out
}

/** Each turn's changes to accept moved to the end of the turn, in the order they came */
function changesLast(items: ChatItem[]): ChatItem[] {
  const out: ChatItem[] = []
  let held: ChatItem[] = []
  for (const it of items) {
    if (it.kind === 'edit') held.push(it)
    else {
      if (it.kind === 'user') {
        out.push(...held)
        held = []
      }
      out.push(it)
    }
  }
  out.push(...held)
  return out
}

/** What kind of step a tool is, for the summary. Agents name their tools by kind */
const KINDS: Record<string, string> = {
  read_note: 'read',
  read: 'read',
  search_notes: 'search',
  search: 'search',
  list_notes: 'list',
  backlinks: 'links',
  components: 'guide',
  slides: 'guide',
  edit: 'edit',
  propose_edit: 'edit',
  propose_note: 'edit',
  propose_component: 'edit',
  delete: 'delete',
  move: 'move',
  execute: 'run',
  fetch: 'fetch',
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const PHRASES: Record<string, (n: number) => string> = {
  read: (n) => `read ${n} ${n === 1 ? 'note' : 'notes'}`,
  search: (n) => `searched ${times(n)}`,
  list: (n) => (n === 1 ? 'listed notes' : `listed notes ${times(n)}`),
  links: (n) => (n === 1 ? 'looked up links' : `looked up links ${times(n)}`),
  guide: (n) => (n === 1 ? 'read a guide' : `read ${n} guides`),
  edit: (n) => `edited ${n} ${n === 1 ? 'file' : 'files'}`,
  delete: (n) => `deleted ${n} ${n === 1 ? 'file' : 'files'}`,
  move: (n) => `moved ${n} ${n === 1 ? 'file' : 'files'}`,
  run: (n) => (n === 1 ? 'ran a command' : `ran ${n} commands`),
  fetch: (n) => (n === 1 ? 'opened a page' : `opened ${n} pages`),
  other: (n) => `${n} other ${n === 1 ? 'step' : 'steps'}`,
}

/** One line for a run of steps: "Read 3 notes, searched twice". Failures are counted at the end */
export function summarize(steps: Step[]): string {
  const counts = new Map<string, number>()
  let failed = 0
  for (const s of steps) {
    if (s.kind !== 'tool') continue
    const kind = KINDS[s.name] ?? 'other'
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
    if (s.status === 'failed') failed++
  }
  // "Other" goes last, whatever came first
  const parts = [...counts].toSorted((a, b) => Number(a[0] === 'other') - Number(b[0] === 'other')).map(([k, n]) => PHRASES[k]!(n))
  if (failed) parts.push(`${failed} did not work`)
  const line = parts.join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

/** The step being done now, if any: its line in the present tense */
export function current(steps: Step[]): string | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]!
    if (s.kind === 'tool' && s.status === 'running') return s.doing ?? s.label
    if (s.kind === 'thinking' && s.ms === undefined) return 'Thinking'
  }
  return null
}

/**
 * Where each turn ends: the index of its last block, with the message that
 * started it and its answer as Markdown (the text blocks, in order).
 */
export function turnEnds(blocks: Block[]): Map<number, { user: string; text: string }> {
  const ends = new Map<number, { user: string; text: string }>()
  let user: string | null = null
  let text: string[] = []
  let lastIndex = -1
  const close = () => {
    if (user !== null && lastIndex >= 0) ends.set(lastIndex, { user, text: text.join('\n\n').trim() })
  }
  blocks.forEach((b, i) => {
    if (b.kind === 'item' && b.item.kind === 'user') {
      close()
      user = b.item.id
      text = []
      lastIndex = -1
      return
    }
    if (b.kind === 'item' && b.item.kind === 'assistant') text.push(b.item.text)
    lastIndex = i
  })
  close()
  return ends
}
