import { componentFile } from '@hatch/blocks'
import { choosePictures } from '@hatch/editor'
import { parseBlocks } from '@hatch/markdown'
import { esc, renderBlocks } from '@hatch/text'
import { isImeKey } from '@hatch/ui-dom'
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { DiffView, noteDiff } from '../components/DiffView.tsx'
import { Icon, type IconName } from '../components/Icon.tsx'
import { Button, Disclosure, IconButton, MenuButton, type MenuEntry, Spinner } from '../components/ui.tsx'
import { relativeTime } from '../history.ts'
import { useListbox } from '../listbox.ts'
import { useAutosize, useResetOn } from '../hooks.ts'
import { useStore } from '../storeContext.ts'
import { atDraftEdge, type ChatController } from './chat.ts'
import type { KeyProvider } from './config.ts'
import type { ChatItem } from './conversations.ts'
import { current, hiddenTool, layout, type Step, summarize, turnEnds } from './steps.ts'
import { Select } from '../components/Select.tsx'
import { modelOptions, providerOptions } from './pickerOptions.ts'

const LINK = '#hb-link:'
/** How far the conversation goes on below what is in view */
const gapBelow = (el: HTMLElement) => el.scrollHeight - el.clientHeight - el.scrollTop
const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const noteName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')

/**
 * An answer's HTML as nodes that fetch nothing. An answer can carry words that
 * came from anywhere (a note made from a public form, a web page an agent
 * read), so a picture in it must never be loaded on sight: its address could
 * hand what the model knows to another server. Pictures on other servers
 * become plain links, and the only ones drawn are inline (data:).
 */
function quietHtml(html: string): DocumentFragment {
  // A template's content is inert: nothing in it loads while it is put right
  const t = document.createElement('template')
  t.innerHTML = html
  for (const el of t.content.querySelectorAll('img, picture, source, video, audio, track')) {
    const src = el.getAttribute('src') ?? ''
    if (el.tagName === 'IMG' && /^data:image\//i.test(src.trim())) {
      el.removeAttribute('srcset')
      continue
    }
    const alt = el.getAttribute('alt')?.trim() ?? ''
    if (/^https?:\/\//i.test(src.trim())) {
      const a = document.createElement('a')
      a.href = src.trim()
      a.className = 'external'
      a.textContent = alt || src.trim()
      el.replaceWith(a)
    } else el.replaceWith(alt)
  }
  // No inline style may name an address either
  for (const el of t.content.querySelectorAll('[style]')) if (/url\s*\(|image-set/i.test(el.getAttribute('style') ?? '')) el.removeAttribute('style')
  return t.content
}

/** An answer, drawn the way notes are: the same Markdown, with [[links]] that open notes */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const store = useStore()
  const html = useMemo(() => renderBlocks(parseBlocks(text), { link: (t) => LINK + encodeURIComponent(t), asset: () => null, math: (tex) => esc(tex), webEmbeds: 'link', remoteImages: 'link' }), [text])
  const box = useRef<HTMLDivElement>(null)
  // The renderer's HTML goes into the page here. It escapes text and cleans any HTML in the answer
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.replaceChildren(quietHtml(html))
    // Links stay links (Enter works on them). One listener sends them to the right place
    const follow = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a') : null
      if (!a) return
      e.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (href.startsWith(LINK)) void store.openLink(decodeURIComponent(href.slice(LINK.length)))
      else if (/^(https?:|mailto:)/i.test(href)) window.open(href, '_blank', 'noopener')
    }
    el.addEventListener('click', follow)
    return () => el.removeEventListener('click', follow)
  }, [html, store])
  return <div className="h-chat-md" ref={box} />
})

const TOOL_ICONS: Record<string, IconName> = { read_note: 'file', read: 'file', search_notes: 'search', search: 'search', list_notes: 'folder', backlinks: 'link', components: 'code', slides: 'expand', propose_edit: 'edit', propose_note: 'edit', propose_component: 'edit', edit: 'edit', delete: 'trash', move: 'folder', execute: 'command', fetch: 'external' }

function ToolRow({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }) {
  return (
    <div className="h-chat-tool" data-status={item.status}>
      {item.status === 'running' ? <Spinner size={13} /> : <Icon name={TOOL_ICONS[item.name] ?? 'command'} size={13} />}
      <span className="h-chat-tool-label">
        {item.status === 'running' ? (item.doing ?? item.label) : item.label}
        {item.status === 'failed' && <span className="h-chat-tool-note"> Did not work{item.detail ? `: ${item.detail}` : ''}</span>}
      </span>
    </div>
  )
}

/** Two or more steps in a row, folded into one line: what is happening now, or what was done */
function StepsLine({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false)
  const now = current(steps)
  return (
    <Disclosure className="h-chat-steps" icon={now ? <Spinner size={13} /> : <Icon name="list" size={13} />} summary={now ?? summarize(steps)} open={open} onToggle={() => setOpen(!open)}>
      {steps.map((s) => (s.kind === 'tool' ? <ToolRow key={s.id} item={s} /> : <ThinkingLine key={s.id} item={s} />))}
    </Disclosure>
  )
}

/** How long the model thought, in words */
function thoughtFor(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 1 ? 'Thought briefly' : s < 60 ? `Thought for ${s}s` : `Thought for ${Math.floor(s / 60)}m ${s % 60}s`
}

/** The model's thinking: open while it thinks, closed once it answers. Opening or closing it by hand wins */
function ThinkingLine({ item }: { item: Extract<ChatItem, { kind: 'thinking' }> }) {
  const [mine, setMine] = useState<boolean | null>(null)
  const done = item.ms !== undefined
  const open = mine ?? !done
  return (
    <Disclosure className="h-chat-thinking" icon={done ? <Icon name="lightbulb" size={13} /> : <Spinner size={13} />} summary={done ? thoughtFor(item.ms!) : 'Thinking'} open={open} onToggle={() => setMine(!open)}>
      <p className="h-chat-thinking-text">{item.text.trim()}</p>
    </Disclosure>
  )
}

/** The notes an answer read, folded to "Used 3 notes" */
function SourcesLine({ item }: { item: Extract<ChatItem, { kind: 'sources' }> }) {
  const store = useStore()
  const [open, setOpen] = useState(false)
  const n = item.paths.length
  return (
    <Disclosure className="h-chat-sources" icon={<Icon name="file" size={13} />} summary={`Used ${n} ${n === 1 ? 'note' : 'notes'}`} open={open} onToggle={() => setOpen(!open)}>
      {item.paths.map((p) => (
        <button key={p} type="button" className="h-linkbtn h-chat-source" data-tip={p} onClick={() => store.open(p)}>
          {noteName(p)}
        </button>
      ))}
    </Disclosure>
  )
}

/** Under a finished answer: copy it, and for the last one, ask again or edit what was asked */
function TurnActions({ text, last, chat, onEdit }: { text: string; last: boolean; chat: ChatController; onEdit(): void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div className="h-chat-turn-actions" role="group" aria-label="Answer actions">
      {text && <IconButton size="sm" icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy answer'} onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})} />}
      {last && <IconButton size="sm" icon="sync" label="Try again" onClick={() => void chat.retry()} />}
      {last && <IconButton size="sm" icon="edit" label="Edit your message" onClick={onEdit} />}
    </div>
  )
}

function EditCard({ item, chat }: { item: Extract<ChatItem, { kind: 'edit' }>; chat: ChatController }) {
  const store = useStore()
  const { edit, status } = item
  const diff = useMemo(() => noteDiff(edit.before ?? '', edit.after), [edit.before, edit.after])
  // A component file opens in Settings, where it shows drawn with its example
  const component = componentFile(edit.path)
  const name = component ?? noteName(edit.path)
  const open = () => (component ? store.showComponent(component) : store.open(edit.path))
  return (
    <section className="h-chat-edit" data-status={status} aria-label={`Proposed change to ${name}`}>
      <div className="h-chat-edit-head">
        {edit.before === null && status !== 'accepted' ? (
          <span className="h-chat-edit-path">{name}</span>
        ) : (
          <button type="button" className="h-linkbtn h-chat-edit-path" data-tip={component ? `Show the ${component} component` : edit.path} onClick={open}>
            {name}
          </button>
        )}
        {edit.before === null ? <span className="h-badge">{component ? 'New component' : 'New note'}</span> : component && <span className="h-badge">Component</span>}
      </div>
      <DiffView diff={diff} label={`Proposed change to ${name}`} />
      {status === 'pending' && (
        <div className="h-chat-actions">
          <Button variant="primary" loading={item.busy} onClick={() => void chat.accept(item.id)}>
            Accept
          </Button>
          <Button onClick={() => chat.reject(item.id)}>Reject</Button>
        </div>
      )}
      {status === 'accepted' && (
        <p className="h-chat-status" role="status">
          Accepted. The version before it is in History.
        </p>
      )}
      {status === 'rejected' && (
        <p className="h-chat-status" role="status">
          Rejected. Nothing was changed.
        </p>
      )}
      {status === 'stale' && (
        <div className="h-chat-stale" role="status">
          <p className="h-chat-status">This note changed since. Nothing was written.</p>
          <Button onClick={() => void chat.rerun(item.id)}>Run again</Button>
        </div>
      )}
    </section>
  )
}

function PermissionCard({ item, chat }: { item: Extract<ChatItem, { kind: 'permission' }>; chat: ChatController }) {
  const { request, status } = item
  const allow = request.options.find((o) => o.kind === 'allow_once')
  const reject = request.options.find((o) => o.kind === 'reject_once')
  return (
    <section className="h-chat-edit" data-status={status} aria-label={request.title}>
      <div className="h-chat-edit-head">
        <Icon name="lock" size={13} />
        <span className="h-chat-edit-path">{request.title}</span>
      </div>
      {request.detail && <pre className="h-chat-cmd">{request.detail}</pre>}
      {request.diffs?.map((d) => <DiffView key={d.path} diff={noteDiff(d.before ?? '', d.after)} label={`Change to ${noteName(d.path)}`} />)}
      {status === 'waiting' ? (
        <div className="h-chat-actions">
          {allow || reject ? (
            <>
              {allow && (
                <Button variant="primary" onClick={() => chat.answer(item.id, allow.id)}>
                  Allow once
                </Button>
              )}
              <Button onClick={() => chat.answer(item.id, reject?.id ?? null)}>Reject</Button>
            </>
          ) : (
            // Never "always": every request is shown and answered on its own (docs/ai.md)
            <>
              {request.options
                .filter((o) => o.kind !== 'allow_always' && o.kind !== 'reject_always')
                .map((o) => (
                  <Button key={o.id} onClick={() => chat.answer(item.id, o.id)}>
                    {o.label}
                  </Button>
                ))}
              <Button onClick={() => chat.answer(item.id, null)}>Reject</Button>
            </>
          )}
        </div>
      ) : (
        <p className="h-chat-status" role="status">
          {status === 'allowed' ? 'Allowed.' : 'Rejected.'}
        </p>
      )}
    </section>
  )
}

function Item({ item, chat }: { item: ChatItem; chat: ChatController }) {
  const store = useStore()
  switch (item.kind) {
    case 'user':
      return (
        <div className="h-chat-user" data-turn={item.id}>
          {item.context.length > 0 && (
            <div className="h-chat-sent-with">
              {item.context.map((c, i) => (
                <span key={i} className="h-chat-chip sent">
                  <Icon name={c.kind === 'note' ? 'file' : c.kind === 'picture' ? 'image' : 'type'} size={12} />
                  <span className="h-chat-chip-text">{c.kind === 'note' ? noteName(c.value) : c.kind === 'picture' ? fileName(c.value) : 'Selection'}</span>
                </span>
              ))}
            </div>
          )}
          <p>{item.text}</p>
        </div>
      )
    case 'assistant':
      return <Markdown text={item.text} />
    case 'thinking':
      return <ThinkingLine item={item} />
    case 'tool':
      // A proposed change is drawn once, as its card. Only a failed proposal keeps its row
      if (hiddenTool(item)) return null
      return <ToolRow item={item} />
    case 'edit':
      return <EditCard item={item} chat={chat} />
    case 'permission':
      return <PermissionCard item={item} chat={chat} />
    case 'sources':
      return <SourcesLine item={item} />
    case 'note':
      return <p className="h-chat-status">{item.text}</p>
    case 'error':
      return (
        <div className="h-chat-error" role="alert">
          <Icon name="alert" size={14} />
          <div>
            <p>{item.error.message}</p>
            {(item.error.code === 'no_key' || item.error.code === 'bad_key' || item.error.code === 'agent' || item.error.code === 'network') && (
              <Button size="sm" onClick={() => store.openSettings('ai')}>
                Open AI settings
              </Button>
            )}
          </div>
        </div>
      )
  }
}

/** One-press questions for an empty chat. About the open note when it goes along */
function starters(note: string | null): string[] {
  return note ? ['Summarize this note', 'Find notes related to this one', 'Turn this note into slides'] : ['What have I written about lately?', 'Which notes have open to-dos?']
}

/** The @ being typed just before the caret, if any */
function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]{0,40})$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null
}

export function ChatPanel() {
  const store = useStore()
  // The panel mounts once the chat has loaded (chatPlugin.ts)
  const chat = store.ai.loaded!
  const config = chat.config
  const state = useSyncExternalStore(chat.subscribe, chat.get)
  const ai = useSyncExternalStore(config.subscribe, config.get)
  const vault = useSyncExternalStore(store.subscribe, () => store.state.vault)
  const scope = useSyncExternalStore(store.subscribe, () => store.state.vaultId)
  const note = useSyncExternalStore(store.subscribe, () => store.activeFile())
  const [text, setText] = useState(state.draft?.text ?? '')
  // Something asked to start a message (Settings, "Make one with the chat"): it goes in the box to finish and send
  useResetOn(state.draft?.n ?? 0, () => {
    if (state.draft) setText(state.draft.text)
  })
  const [caret, setCaret] = useState(0)
  const [selected, setSelected] = useState('')
  const [closedAt, setClosedAt] = useState<number | null>(null)
  const [dropping, setDropping] = useState(false)
  // Pictures dropped on the message box go with the next message, saved in the vault
  const composer = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const form = composer.current
    if (!form) return undefined
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setDropping(true)
    }
    const leave = (e: DragEvent) => {
      if (!form.contains(e.relatedTarget as Node | null)) setDropping(false)
    }
    const drop = (e: DragEvent) => {
      setDropping(false)
      const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (!files.length) return
      e.preventDefault()
      void chat.attachPictures(files)
    }
    form.addEventListener('dragover', over)
    form.addEventListener('dragleave', leave)
    form.addEventListener('drop', drop)
    return () => {
      form.removeEventListener('dragover', over)
      form.removeEventListener('dragleave', leave)
      form.removeEventListener('drop', drop)
    }
  }, [chat])
  const input = useRef<HTMLTextAreaElement>(null)
  useAutosize(input, text)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void chat.opened()
  }, [chat, scope])

  // The selection in the note, as a chip. A new selection brings back a chip that was taken off
  useEffect(() => {
    const read = () => {
      const now = chat.selection()
      setSelected((was) => {
        if (now !== was) chat.setSelectionOff(false)
        return now
      })
    }
    read()
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [chat, note])

  // One rule for scrolling: while the conversation is at its end, it stays at its end, so the newest
  // text is always in view and nothing below it is empty. It holds still once the person scrolls up,
  // or selects text in it, and "Jump to latest" takes them back.
  // Changes to accept sit at the end of their turn (steps.ts), so following the end keeps Accept still
  const stick = useRef(true)
  // Where this code last put it: its scroll event can arrive after more text came in, and must not count as the person scrolling up
  const placed = useRef<number | null>(null)
  const [below, setBelow] = useState(false)
  const lastUser = state.items.findLast((it) => it.kind === 'user')?.id ?? null
  const turn = `${state.id}:${lastUser}`
  const seen = useRef(turn)
  const fit = useRef(() => {})
  fit.current = () => {
    const el = log.current
    if (!el) return
    // A new message, or another chat opened: back to the end
    if (seen.current !== turn) {
      seen.current = turn
      stick.current = true
    }
    if (stick.current) {
      el.scrollTop = el.scrollHeight
      placed.current = el.scrollTop
    }
    setBelow(gapBelow(el) > 24)
  }
  // Before the paint, so new text never shows a frame out of place
  useLayoutEffect(() => fit.current(), [state.items, state.busy])
  // The panel or anything in it changes size (a picture or a component that draws late, the box growing with the draft)
  const sized = useRef<ResizeObserver | null>(null)
  useLayoutEffect(() => {
    const el = log.current
    if (!el) return undefined
    const ro = new ResizeObserver(() => fit.current())
    ro.observe(el)
    sized.current = ro
    return () => {
      ro.disconnect()
      sized.current = null
    }
  }, [])
  useLayoutEffect(() => {
    const el = log.current
    const ro = sized.current
    if (!el || !ro) return
    for (const child of el.children) ro.observe(child)
  }, [state.items, state.busy])
  // Selecting text to copy holds the conversation still
  useEffect(() => {
    const hold = () => {
      const sel = document.getSelection()
      if (sel && !sel.isCollapsed && log.current?.contains(sel.anchorNode)) stick.current = false
    }
    document.addEventListener('selectionchange', hold)
    return () => document.removeEventListener('selectionchange', hold)
  }, [])
  const jump = () => {
    stick.current = true
    fit.current()
  }

  const mention = mentionAt(text, caret)
  const suggesting = !!mention && closedAt !== mention.start && !!vault
  const query = suggesting ? mention.query : null
  // Only while an @ is being typed, so the search runs on those keystrokes alone
  const hits = query !== null && vault ? vault.search(query, 6).filter((h) => h.path.endsWith('.md')) : []
  const pick = (path: string) => {
    if (!mention) return
    chat.mention(path)
    const next = text.slice(0, mention.start) + text.slice(caret)
    setText(next)
    setCaret(mention.start)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(mention.start, mention.start)
    })
  }
  const lb = useListbox(hits, { onPick: (h) => pick(h.path), resetOn: mention?.query })
  const open = suggesting && hits.length > 0

  const send = () => {
    const typed = text
    if (!typed.trim() || state.busy) return
    setText('')
    setCaret(0)
    void chat.send(typed)
  }

  const provider = ai.settings.provider
  const agents = (ai.agents ?? []).filter((a) => a.found)
  const keyed: KeyProvider | null = provider === 'anthropic' || provider === 'openai' ? provider : null
  const models = keyed ? config.modelsFor(keyed) : []
  const model = keyed ? config.model(keyed) : ''
  const setUp = ai.loaded && !ai.hasKey.anthropic && !ai.hasKey.openai && !ai.settings.openaiBaseUrl && !agents.length
  // With no way to run a model yet, the pickers show nothing chosen rather than a default nobody can use
  const keyless = keyed !== null && ai.loaded && !ai.hasKey[keyed] && !(keyed === 'openai' && ai.settings.openaiBaseUrl)
  const pending = chat.pending()
  const blocks = useMemo(() => layout(state.items), [state.items])
  // Where each finished turn ends, and its answer as Markdown, for the actions under it
  const ends = useMemo(() => turnEnds(blocks), [blocks])
  const lastAsked = chat.lastAsked()
  const edit = () => {
    const was = chat.startEdit()
    if (was === null) return
    setText(was)
    setCaret(was.length)
    requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.setSelectionRange(was.length, was.length)
    })
  }
  const cancelEdit = () => {
    chat.cancelEdit()
    setText('')
    setCaret(0)
  }

  const earlier = (): MenuEntry[] =>
    state.history.length
      ? state.history.map((h) => ({ label: h.title || 'Untitled chat', hint: relativeTime(h.at), icon: h.id === state.id ? ('check' as const) : undefined, onSelect: () => void chat.open(h.id) }))
      : [{ label: 'No earlier chats', disabled: true, onSelect() {} }]

  return (
    <div className="h-chat">
      <div className="h-chat-bar">
        <Select
          size="sm"
          className="h-chat-provider"
          label="Provider"
          value={setUp ? '' : provider}
          placeholder=""
          options={providerOptions(provider, agents)}
          onChange={(id) => {
            config.setProvider(id)
            if (id === 'anthropic' || id === 'openai') void config.refreshModels(id)
          }}
        />
        {keyed &&
          (models.length ? (
            <Select size="sm" className="h-chat-model" label="Model" value={keyless ? '' : model} placeholder="" options={modelOptions(keyless ? '' : model, models)} onChange={(m) => config.setModel(keyed, m)} onOpen={() => void config.prefetchModels()} />
          ) : (
            <input className="h-input sm h-chat-model" aria-label="Model" placeholder="Model name" value={model} spellCheck={false} onChange={(e) => config.setModel(keyed, e.target.value)} onFocus={() => void config.refreshModels(keyed)} />
          ))}
        <span className="h-chat-bar-space" />
        <button
          type="button"
          className="h-icon-btn sm"
          aria-label="New chat"
          data-tip="New chat"
          onClick={() => {
            chat.newChat()
            input.current?.focus()
          }}
        >
          <Icon name="plus" size={14} />
        </button>
        <MenuButton label="Earlier chats" icon="history" items={earlier} className="h-icon-btn sm" />
        <button type="button" className="h-icon-btn sm" aria-label="AI settings" data-tip="AI settings" onClick={() => store.openSettings('ai')}>
          <Icon name="settings" size={14} />
        </button>
      </div>

      <div className="h-chat-logwrap">
        <div
          className="h-chat-log"
          ref={log}
          role="log"
          aria-label="Conversation"
          aria-busy={state.busy}
          onScroll={(e) => {
            // At the end (the person scrolled there, or this code put it there) it follows again. Anywhere else it holds
            const el = e.currentTarget
            if (placed.current !== null && Math.abs(el.scrollTop - placed.current) < 1) return
            placed.current = null
            const gap = gapBelow(el)
            stick.current = gap < 4
            setBelow(gap > 24)
          }}
          onWheel={(e) => {
            // Up at once, before the next text pulls it back down
            if (e.deltaY < 0) stick.current = false
          }}
        >
          {!state.items.length && !state.resuming && (
            <div className="h-chat-empty">
              <p>Ask about your notes, or ask for a change. You see every change as a diff before it goes into a note.</p>
              {setUp ? (
                <>
                  <p>To start, add an API key{config.canRunAgents ? ' or install an agent' : ''}.</p>
                  <Button onClick={() => store.openSettings('ai')}>Open AI settings</Button>
                </>
              ) : (
                vault && (
                  <div className="h-chat-starters" role="group" aria-label="Try asking">
                    {starters(note?.endsWith('.md') && state.withNote ? note : null).map((p) => (
                      <Button key={p} variant="ghost" size="sm" className="h-chat-starter" onClick={() => void chat.send(p)}>
                        {p}
                      </Button>
                    ))}
                  </div>
                )
              )}
            </div>
          )}
          {blocks.map((b, i) => {
            const end = ends.get(i)
            const last = !!end && end.user === lastAsked?.id && !state.busy
            return (
              <Fragment key={b.kind === 'steps' ? b.id : b.item.id}>
                {b.kind === 'steps' ? <StepsLine steps={b.steps} /> : <Item item={b.item} chat={chat} />}
                {/* The answer still coming in keeps the actions' room under it, so nothing moves up when they come */}
                {end && (state.busy && end.user === lastUser ? <div className="h-chat-turn-actions" aria-hidden /> : (end.text || last) && <TurnActions text={end.text} last={last} chat={chat} onEdit={edit} />)}
              </Fragment>
            )
          })}
          {state.busy && state.items[state.items.length - 1]?.kind === 'user' && (
            <div className="h-chat-tool">
              <Spinner size={13} />
              <span className="h-chat-tool-label">Thinking</span>
            </div>
          )}
        </div>
        {below && (
          <Button size="sm" icon="chevronDown" className="h-chat-jump" onClick={jump}>
            Jump to latest
          </Button>
        )}
      </div>

      {pending.length > 1 && (
        <div className="h-chat-all">
          <span>{pending.length} changes waiting</span>
          <Button size="sm" onClick={() => void chat.acceptAll()}>
            Accept all
          </Button>
        </div>
      )}

      <form
        ref={composer}
        className="h-chat-composer"
        data-dropping={dropping || undefined}
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        {open && (
          <div className="h-chat-suggest" {...lb.listProps} aria-label="Notes">
            {hits.map((h, i) => (
              <div
                key={h.path}
                className="h-menu-item"
                {...lb.optionProps(i, { click: false })}
                role="option"
                aria-selected={i === lb.index}
                tabIndex={-1}
                // On the way down, so the box keeps the focus
                onMouseDown={(e) => {
                  e.preventDefault()
                  pick(h.path)
                }}
              >
                <Icon name="file" size={15} />
                <span className="h-menu-label">{h.title}</span>
                {h.path.includes('/') && <span className="h-menu-hint">{h.path.slice(0, h.path.lastIndexOf('/'))}</span>}
              </div>
            ))}
          </div>
        )}
        {(state.withNote && note?.endsWith('.md')) || (selected && !state.selectionOff) || state.mentions.length || state.pictures.length ? (
          <div className="h-chat-chips" role="group" aria-label="Sent with your message">
            {state.withNote && note?.endsWith('.md') && <Chip icon="file" text={noteName(note)} label={`the open note, ${noteName(note)}`} onRemove={() => chat.setWithNote(false)} />}
            {selected && !state.selectionOff && <Chip icon="type" text="Selection" label="the selected text" onRemove={() => chat.setSelectionOff(true)} />}
            {state.mentions
              .filter((m) => !(m === note && state.withNote))
              .map((m) => (
                <Chip key={m} icon="file" text={noteName(m)} label={noteName(m)} onRemove={() => chat.unmention(m)} />
              ))}
            {state.pictures.map((p) => (
              <Chip key={p} icon="image" text={fileName(p)} label={`the picture ${fileName(p)}`} onRemove={() => chat.unattachPicture(p)} />
            ))}
          </div>
        ) : note?.endsWith('.md') ? (
          <div className="h-chat-chips">
            <button type="button" className="h-btn ghost sm" onClick={() => chat.setWithNote(true)}>
              <Icon name="plus" size={14} />
              Add the open note
            </button>
          </div>
        ) : null}
        {state.editing && (
          <div className="h-chat-editing" role="status">
            <Icon name="edit" size={13} />
            <span>Editing your message. Sending replaces it and the answer after it.</span>
            <Button variant="ghost" size="sm" onClick={cancelEdit}>
              Cancel
            </Button>
          </div>
        )}
        <textarea
          ref={input}
          className="h-input h-chat-input"
          rows={2}
          value={text}
          aria-label="Message"
          placeholder="Ask about your notes. Type @ to add a note"
          {...(open ? lb.inputProps : {})}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
            setClosedAt(null)
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
            if (!files.length) return
            e.preventDefault()
            void chat.attachPictures(files)
          }}
          onKeyDown={(e) => {
            if (isImeKey(e)) return
            if (open) {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                return setClosedAt(mention.start)
              }
              if (e.key === 'Tab') {
                e.preventDefault()
                return pick(hits[lb.index]!.path)
              }
              if (lb.onKeyDown(e)) return
            }
            // The conversation scrolls from here, so reading back never needs the mouse. Only from the
            // edge of the draft: inside a longer one, Page Up and Page Down still move the caret
            if ((e.key === 'PageUp' || e.key === 'PageDown') && log.current && !e.shiftKey && atDraftEdge(e.currentTarget, e.key === 'PageUp')) {
              e.preventDefault()
              if (e.key === 'PageUp') stick.current = false
              log.current.scrollBy({ top: (e.key === 'PageUp' ? -0.8 : 0.8) * log.current.clientHeight })
              return
            }
            if (e.key === 'Escape' && state.editing) {
              e.preventDefault()
              e.stopPropagation()
              return cancelEdit()
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="h-chat-send">
          <IconButton size="sm" icon="image" label="Attach pictures" onClick={() => choosePictures((files) => void chat.attachPictures(files))} />
          <span className="h-chat-hint">Enter sends. Shift and Enter adds a line</span>
          {state.busy ? (
            <Button onClick={() => chat.stop()}>Stop</Button>
          ) : (
            <Button variant="primary" type="submit" aria-disabled={!text.trim() || undefined}>
              Send
            </Button>
          )}
        </div>
      </form>
    </div>
  )
}

function Chip({ icon, text, label, onRemove }: { icon: IconName; text: string; label: string; onRemove(): void }) {
  return (
    <span className="h-chat-chip">
      <Icon name={icon} size={12} />
      <span className="h-chat-chip-text">{text}</span>
      <button type="button" className="h-icon-btn sm nested h-chat-chip-x" aria-label={`Don't send ${label}`} data-tip="Don't send" onClick={onRemove}>
        <Icon name="x" size={12} />
      </button>
    </span>
  )
}
