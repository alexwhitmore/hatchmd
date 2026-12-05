import { Fragment } from 'prosemirror-model'
import type { EditorState, Transaction } from 'prosemirror-state'
import { fragmentToMarkdown, markdownToFragment } from './bridge.ts'
import type { AskAi, AskAiRequest } from './extension.ts'
import { button, iconButton, icon, input as field, menuItem } from '@hatch/ui-dom'

/**
 * Ask AI, inside the selection toolbar. The person picks or types what to
 * change, the host's AI writes the new text, and it shows under the field
 * while it arrives. Nothing in the note changes until Replace or Insert
 * below, and both are one step that Undo takes back.
 */

/** One press asks for these. Typing anything else works too */
const AI_PICKS: readonly { label: string; instruction: string }[] = [
  { label: 'Improve writing', instruction: 'Improve the writing. Keep the meaning.' },
  { label: 'Fix spelling and grammar', instruction: 'Fix spelling and grammar. Change nothing else.' },
  { label: 'Make shorter', instruction: 'Make it shorter. Keep the meaning.' },
  { label: 'Make simpler', instruction: 'Use simpler words and shorter sentences.' },
]

/** How much of the text around the selection goes along, each side */
const AROUND = 600

/** What to send for the selection: its Markdown, and the words beside it in the same block */
export function askAiRequest(state: EditorState, instruction: string): AskAiRequest {
  const { from, to, $from, $to } = state.selection
  // Inside one block the slice is its words. They go as inline Markdown, so words in a heading don't become "## words"
  const words = state.doc.slice(from, to).content
  const para = state.schema.nodes.paragraph!
  const text = words.firstChild?.isInline ? fragmentToMarkdown(Fragment.from(para.create(null, words))) : fragmentToMarkdown(words)
  return {
    instruction,
    text,
    before: $from.parent.textBetween(0, $from.parentOffset).slice(-AROUND),
    after: $to.parent.textBetween($to.parentOffset, $to.parent.content.size).slice(0, AROUND),
  }
}

/** What a model wraps around an answer it was told not to wrap: a code fence, quotes, a leading label */
export function cleanAiText(raw: string): string {
  let text = raw.trim()
  const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(text)
  if (fence) text = fence[1]!.trim()
  if (/^"""[\s\S]*"""$/.test(text)) text = text.slice(3, -3).trim()
  return text
}

/**
 * Put the new text in. `replace` takes the selection's place: one block of
 * text goes in as words, so a heading stays a heading. `below` adds it as
 * blocks after the selection's block. Null when there's nothing to put in.
 */
export function aiTransaction(state: EditorState, raw: string, mode: 'replace' | 'below'): Transaction | null {
  const text = cleanAiText(raw)
  if (!text) return null
  const frag = markdownToFragment(state.schema, text)
  if (!frag.size) return null
  const { from, to, $to } = state.selection
  if (mode === 'below') {
    const at = $to.after($to.depth)
    return state.tr.insert(at, frag)
  }
  const only = frag.childCount === 1 ? frag.firstChild! : null
  if (only?.isTextblock) return state.tr.replaceWith(from, to, only.content)
  return state.tr.replaceWith(from, to, frag)
}

type Phase = 'ask' | 'writing' | 'done' | 'failed'

export interface AiPanelHost {
  ai: AskAi
  state(): EditorState
  /** Put the new text in and close (true), or say why not (false) */
  apply(text: string, mode: 'replace' | 'below'): boolean
  /** Close without changing anything and go back to the text */
  close(): void
  /** The panel changed size: place the toolbar again */
  moved(): void
}

/** The panel the toolbar shows in place of its buttons */
export function aiPanel(host: AiPanelHost): { el: HTMLElement; first: HTMLElement; stop(): void } {
  const el = document.createElement('div')
  el.className = 'h-bubble-ai'

  const form = document.createElement('form')
  form.className = 'h-bubble-ai-ask'
  const mark = icon('sparkles', 14, 'h-bubble-ai-mark')
  const box = field({ size: 'sm', className: 'h-bubble-input', placeholder: 'Ask AI to change this', ariaLabel: 'Ask AI to change the selected text' })
  box.autocomplete = 'off'
  const send = iconButton({ label: 'Ask', icon: 'forward', size: 'sm', iconSize: 16, keepFocus: true })
  send.type = 'submit'
  const stopBtn = iconButton({ label: 'Stop', icon: 'x', size: 'sm', iconSize: 16, keepFocus: true })
  form.append(mark, box, send)

  // The answer as it arrives. Plain text: it is Markdown until it goes in
  const out = document.createElement('div')
  out.className = 'h-bubble-ai-out'
  out.setAttribute('role', 'status')
  out.setAttribute('aria-live', 'polite')
  out.setAttribute('aria-label', 'Suggested text')
  out.hidden = true

  const note = document.createElement('p')
  note.className = 'h-bubble-note'
  note.setAttribute('role', 'alert')
  note.hidden = true

  const picks = document.createElement('div')
  picks.className = 'h-bubble-ai-picks'
  picks.setAttribute('role', 'menu')
  picks.setAttribute('aria-label', 'Suggestions')

  const actions = document.createElement('div')
  actions.className = 'h-bubble-ai-actions'
  actions.hidden = true
  const replace = button({ label: 'Replace', variant: 'primary', size: 'sm', keepFocus: true })
  const below = button({ label: 'Insert below', size: 'sm', keepFocus: true })
  const again = button({ label: 'Try again', size: 'sm', icon: 'sync', keepFocus: true })
  const discard = button({ label: 'Discard', variant: 'ghost', size: 'sm', keepFocus: true })
  actions.append(replace, below, again, discard)

  el.append(form, out, note, actions, picks)

  let phase: Phase = 'ask'
  let text = ''
  let asked = ''
  let abort: AbortController | null = null

  const set = (next: Phase) => {
    phase = next
    const writing = next === 'writing'
    // Stop takes Ask's place while the answer is on its way
    const [gone, shown] = writing ? [send, stopBtn] : [stopBtn, send]
    if (gone.isConnected) gone.replaceWith(shown)
    box.readOnly = writing
    out.hidden = !text
    out.setAttribute('aria-busy', String(writing))
    actions.hidden = next !== 'done'
    picks.hidden = next !== 'ask'
    host.moved()
  }
  const fail = (message: string) => {
    note.textContent = message
    note.hidden = false
    set('failed')
    box.focus()
  }

  const ask = async (instruction: string) => {
    const said = instruction.trim()
    if (!said || phase === 'writing') return
    abort?.abort()
    const mine = (abort = new AbortController())
    asked = said
    text = ''
    out.textContent = ''
    note.hidden = true
    // Focus on a button that is about to hide (Try again, Replace) would leave the toolbar, and close it
    box.focus()
    set('writing')
    try {
      for await (const piece of host.ai.rewrite(askAiRequest(host.state(), said), mine.signal)) {
        if (mine.signal.aborted) return
        text += piece
        out.textContent = text
        if (out.hidden) out.hidden = false
        host.moved()
      }
      if (mine.signal.aborted) return
      if (!cleanAiText(text)) return fail('The answer came back empty. Try asking another way.')
      set('done')
      replace.focus()
    } catch (e) {
      if (mine.signal.aborted) return
      fail(e instanceof Error && e.message ? e.message : 'Something went wrong. Try again.')
    } finally {
      if (abort === mine) abort = null
    }
  }

  const stop = () => {
    abort?.abort()
    abort = null
  }

  for (const p of AI_PICKS) {
    picks.append(
      menuItem({
        label: p.label,
        keepFocus: true,
        onSelect: () => {
          box.value = p.label
          void ask(p.instruction)
        },
      }),
    )
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const typed = box.value.trim()
    // A pick that was not changed asks for what the pick means
    void ask(AI_PICKS.find((p) => p.label === typed)?.instruction ?? typed)
  })
  stopBtn.addEventListener('click', () => {
    stop()
    set(text ? 'done' : 'ask')
    box.focus()
  })
  const put = (mode: 'replace' | 'below') => {
    if (!host.apply(text, mode)) fail('The text changed since. Ask again.')
  }
  replace.addEventListener('click', () => put('replace'))
  below.addEventListener('click', () => put('below'))
  again.addEventListener('click', () => void ask(asked))
  discard.addEventListener('click', () => host.close())

  // The toolbar's own keys (arrows between buttons) don't apply here
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      stop()
      host.close()
      return
    }
    const items = [...picks.querySelectorAll<HTMLElement>('[role=menuitem]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown' && !picks.hidden && (e.target === box || at >= 0)) {
      e.preventDefault()
      items[(at + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp' && at >= 0) {
      e.preventDefault()
      ;(at === 0 ? box : items[at - 1]!).focus()
    }
    e.stopPropagation()
  })

  set('ask')
  return { el, first: box, stop }
}
