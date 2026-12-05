import { Button } from '@hatch/app/ui'
import { defaultSlashItems, defineExtension, type Editor, type LinkCandidate, slashExtension, type SlashItem } from '@hatch/editor'
import { HatchEditor } from '@hatch/editor/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from './state.ts'

/** What the / menu offers in a message: first the two ways to point at something, then the blocks a message uses */
const BLOCKS = new Set(['bullet', 'ordered', 'task', 'quote', 'callout', 'code'])
const typeText =
  (text: string): SlashItem['apply'] =>
  (view) =>
    view.dispatch(view.state.tr.insertText(text))

function chatSlashItems(): SlashItem[] {
  return [
    { id: 'link', title: 'Link a page or task', glyph: '[[', keywords: 'link page task doc note', hint: '[[', group: 'Basics', about: 'Opens the list of pages and tasks', apply: typeText('[[') },
    { id: 'mention', title: 'Mention someone', glyph: '@', keywords: 'mention person people member at', hint: '@', group: 'Basics', about: 'Lets them know', apply: typeText('@') },
    ...defaultSlashItems().filter((i) => BLOCKS.has(i.id)),
  ]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The box a message is written in: Hatch's own editor, so it has the / menu,
 * [[links]] to pages and tasks, @ for people, lists, quotes and code, as a
 * note does. Enter sends; Shift and Enter adds a line, and inside a list or
 * code Enter carries on the list or the code.
 *
 * People are offered with the pages after @, and a picked person is written
 * as @Name in the message (how agents and search read a mention), not as a link.
 */
export function ChatBox({
  label,
  initial = '',
  disabled = false,
  onSend,
  onTyping,
  onCancel,
}: {
  label: string
  initial?: string
  disabled?: boolean
  onSend(text: string, me: string): Promise<unknown>
  /** Each change that leaves text in the box: others see you typing */
  onTyping?(): void
  onCancel?(): void
}) {
  const { team, me } = useSession()
  const members = team.info().members
  // Longest names first, so "Ann Lee" is found before "Ann"
  const names = useMemo(
    () =>
      members
        .toSorted((a, b) => b.length - a.length)
        .map(escape)
        .join('|') || '(?!)',
    [members],
  )
  const people = useMemo(() => new RegExp(`\\[\\[(${names})\\]\\]`, 'giu'), [names])
  const atPeople = useMemo(() => new RegExp(`(^|[\\s(])@(${names})(?![\\p{L}\\p{N}_])`, 'giu'), [names])
  const [value, setValue] = useState(() => initial.replace(atPeople, '$1[[$2]]'))
  const [busy, setBusy] = useState(false)
  const editor = useRef<Editor | null>(null)
  const off = disabled || !me

  const send = useRef<() => void>(() => {})
  send.current = () => {
    const md = (editor.current?.getMarkdown() ?? value).replace(people, (_, name: string) => `@${members.find((m) => m.toLowerCase() === name.toLowerCase()) ?? name}`).trim()
    if (!md || busy || off) return
    setBusy(true)
    void onSend(md, me)
      .then(() => {
        setValue('')
        editor.current?.setMarkdown('')
      })
      .finally(() => {
        setBusy(false)
        editor.current?.view.focus()
      })
  }
  // Read as unavailable while it can't be typed in, as a disabled field is
  useEffect(() => {
    const dom = editor.current?.view.dom
    if (off) dom?.setAttribute('aria-disabled', 'true')
    else dom?.removeAttribute('aria-disabled')
  })
  const cancel = useRef(onCancel)
  cancel.current = onCancel
  // Read once when the editor starts: the keys call through refs, so they always act on what's there now
  const extensions = useMemo(
    () => [
      slashExtension(chatSlashItems()),
      defineExtension({
        name: 'chatSend',
        priority: 150,
        keymap: () => ({
          Enter: (state) => {
            const { $from } = state.selection
            for (let d = $from.depth; d > 0; d--) {
              const t = $from.node(d).type.name
              // A new line of code, or the next item of a list (an empty one ends the list)
              if (t === 'code_block' || t === 'list_item') return false
            }
            send.current()
            return true
          },
          'Mod-Enter': () => {
            send.current()
            return true
          },
          Escape: () => {
            if (!cancel.current) return false
            cancel.current()
            return true
          },
        }),
      }),
    ],
    [],
  )

  // People come first after @, and after the pages after [[
  const candidates = (): LinkCandidate[] => [
    ...members.filter((m) => m.toLowerCase() !== me.toLowerCase()).map((m) => ({ target: m, title: m, folder: 'People', person: true })),
    ...team.vault
      .allNotes()
      .filter((n) => !n.path.startsWith('Chat/'))
      .map((n) => ({ target: n.name, title: n.name, folder: n.folder, mtime: n.mtime })),
  ]

  return (
    <form
      className="t-composer"
      onSubmit={(e) => {
        e.preventDefault()
        send.current()
      }}
    >
      <HatchEditor
        className="t-composer-box"
        value={value}
        onChange={(md) => {
          setValue(md)
          if (md.trim()) onTyping?.()
        }}
        editable={!off}
        editorRef={(ed) => {
          editor.current = ed
          // The editable area is the field: named like one, for screen readers and for tests
          ed?.view.dom.setAttribute('aria-label', label)
          ed?.view.dom.setAttribute('aria-multiline', 'true')
          ed?.view.dom.setAttribute('role', 'textbox')
          // The / and [[ menus open over the page, not squeezed inside this small box
          ed?.view.dom.closest('.t-composer-box')?.setAttribute('data-menus-over', '')
        }}
        extensions={extensions}
        placeholder={label}
        linkCandidates={candidates}
        linkExists={(t) => members.some((m) => m.toLowerCase() === t.toLowerCase()) || team.vault.resolveLink(t, 'Chat/') !== null}
      />
      <div className="t-composer-foot">
        <span className="t-composer-hint">Enter sends, Shift and Enter adds a line. Type / for more</span>
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button size="sm" variant="primary" type="submit" loading={busy} aria-disabled={off || !value.trim() || undefined}>
          {initial ? 'Save' : 'Send'}
        </Button>
      </div>
    </form>
  )
}
