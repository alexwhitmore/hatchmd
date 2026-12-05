import { Button, IconButton, MenuButton } from '@hatch/app/ui'
import { useChannel, useGrow, useThread } from '@hatch/react'
import { dayPath, type Message, threadPath } from '@hatch/team-model'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Composer } from './Editor.tsx'
import { Markdown } from './Markdown.tsx'
import { Avatar } from './ProjectView.tsx'
import { go, useSession } from './state.ts'

/** Changing and taking out messages, from the channel or a thread */
interface Actions {
  edit(m: Message, text: string): Promise<void>
  remove(m: Message): Promise<void>
}

export function ChatView({ channel, thread }: { channel: string; thread?: string }) {
  const { messages, send, edit, remove, typing, notifyTyping, threadCounts, hasOlder, loadOlder } = useChannel(channel)
  const actions = useMemo<Actions>(() => ({ edit, remove }), [edit, remove])
  const root = thread ? messages?.find((m) => m.id === thread) : undefined

  return (
    <div className={thread ? 't-chat t-chat-split' : 't-chat'}>
      <section className="t-chat-main" aria-label={`#${channel}`}>
        <header className="t-head t-chat-head">
          <h1>#{channel}</h1>
        </header>
        <MessageList
          messages={messages}
          channel={channel}
          counts={threadCounts}
          actions={actions}
          from={(m) => dayPath(channel, m.day)}
          before={
            hasOlder ? (
              <Button size="sm" variant="ghost" className="t-older" onClick={loadOlder}>
                Show older messages
              </Button>
            ) : null
          }
          threads
        />
        <Typing names={typing} />
        <Composer label={`Message #${channel}`} onTyping={notifyTyping} onSend={send} />
      </section>
      {thread ? <ThreadPanel channel={channel} id={thread} root={root} rootActions={actions} /> : null}
    </div>
  )
}

/** Who else is typing, said once for screen readers rather than on each change */
function Typing({ names }: { names: string[] }) {
  const text = !names.length ? '' : names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing'
  return (
    <div className="t-typing">
      <span className="t-quiet" aria-live="polite">
        {text}
      </span>
    </div>
  )
}

function ThreadPanel({ channel, id, root, rootActions }: { channel: string; id: string; root: Message | undefined; rootActions: Actions }) {
  const { replies, started, send, edit, remove, typing, notifyTyping } = useThread(channel, id)
  const actions = useMemo<Actions>(() => ({ edit, remove }), [edit, remove])
  return (
    <aside className="t-thread" aria-label="Thread">
      <header className="t-thread-head">
        <h2>Thread</h2>
        <IconButton icon="x" label="Close thread" onClick={() => go({ kind: 'chat', channel })} />
      </header>
      {root ? <MessageList messages={[root]} channel={channel} actions={rootActions} from={() => dayPath(channel, root.day)} /> : null}
      <MessageList messages={replies} channel={channel} actions={actions} from={() => threadPath(channel, id)} thread={id} />
      <Typing names={typing} />
      {/* A new thread waits for the message it answers, so its note links to the right day. One that exists already doesn't need it (its first message may be older than the days loaded) */}
      <Composer label="Reply" disabled={!root && !started} onTyping={notifyTyping} onSend={(text) => send(text, root?.day ?? null)} />
    </aside>
  )
}

function MessageList({
  messages,
  channel,
  counts,
  actions,
  from,
  before,
  threads = false,
  thread,
}: {
  messages: Message[] | null
  channel: string
  counts?: Map<string, number>
  actions: Actions
  from(m: Message): string
  before?: React.ReactNode
  /** Messages can start threads (the channel, not a thread) */
  threads?: boolean
  thread?: string
}) {
  const { team, me } = useSession()
  const list = team.info().members
  // One array while the names stay the same, so messages don't render again for a new copy of it
  const key = list.join('\n')
  const members = useMemo(() => (key ? key.split('\n') : []), [key])
  const box = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const count = messages?.length ?? 0
  // A busy day draws its newest messages first, then older ones a page at a time as you scroll up
  const { shown, edge } = useGrow(count, 100)
  const first = count - shown
  const last = messages?.at(-1)?.id
  // New messages scroll into view, the way chat apps open at the bottom
  useLayoutEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [last])
  // Older messages drawn above: the ones on screen stay where they were (kept as the distance from the bottom)
  const fromBottom = useRef(0)
  const prevFirst = useRef(first)
  useLayoutEffect(() => {
    if (prevFirst.current !== first && box.current && first < prevFirst.current) box.current.scrollTop = box.current.scrollHeight - fromBottom.current
    prevFirst.current = first
  }, [first])
  const [editing, setEditing] = useState<string | null>(null)
  if (!messages) return <div className="t-messages" />
  return (
    <div
      className="t-messages"
      ref={box}
      onScroll={(e) => {
        fromBottom.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop
      }}
    >
      {first > 0 ? <div ref={edge} className="t-grow-edge" aria-hidden="true" /> : before}
      <ol>
        {messages.slice(first).map((m, i) => {
          // The first one drawn always shows its day: the message before it isn't on screen
          const prev = i ? messages[first + i - 1] : undefined
          return (
            <MessageItem
              key={m.id}
              m={m}
              showDay={!thread && !!m.day && m.day !== prev?.day}
              replies={counts?.get(m.id) ?? 0}
              channel={channel}
              from={from(m)}
              members={members}
              mine={m.author === me}
              threads={threads}
              actions={actions}
              editing={editing === m.id}
              setEditing={setEditing}
            />
          )
        })}
      </ol>
      <div ref={end} />
    </div>
  )
}

/** One message. Drawn again only when its own props change, so posting on a busy day touches one message, not thousands */
interface ItemProps {
  m: Message
  showDay: boolean
  replies: number
  channel: string
  from: string
  members: readonly string[]
  mine: boolean
  threads: boolean
  actions: Actions
  editing: boolean
  setEditing(id: string | null): void
}

const MessageItem = memo(function MessageItem({ m, showDay, replies, channel, from, members, mine, threads, actions, editing, setEditing }: ItemProps) {
  const open = () => go({ kind: 'chat', channel, thread: m.id })
  return (
    <li className="t-message">
      {showDay ? (
        <div className="t-day" role="separator">
          {formatDay(m.day)}
        </div>
      ) : null}
      <div className="t-message-head">
        <Avatar name={m.author} />
        <span className="t-author">{m.author}</span>
        <time className="t-quiet">{m.time}</time>
        <span className="t-message-actions">
          {threads ? <IconButton icon="comment" size="sm" label="Reply in thread" onClick={open} /> : null}
          {mine ? (
            <MenuButton
              className="h-icon-btn sm"
              label="Message actions"
              items={() => [
                { label: 'Edit', icon: 'edit', onSelect: () => setEditing(m.id) },
                { label: 'Delete', icon: 'trash', danger: true, onSelect: () => void actions.remove(m) },
              ]}
            />
          ) : null}
        </span>
      </div>
      {editing ? (
        <Composer
          label="Edit message"
          initial={m.body}
          onSend={async (text) => {
            await actions.edit(m, text)
            setEditing(null)
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <Markdown text={m.body} from={from} members={members} />
      )}
      {replies && threads ? (
        <Button variant="ghost" size="sm" className="t-replies" onClick={open}>
          {replies === 1 ? '1 reply' : `${replies} replies`}
        </Button>
      ) : null}
    </li>
  )
}, sameMessage)

/** The same message as last time, though a reload parsed it into a new object */
function sameMessage(a: ItemProps, b: ItemProps) {
  for (const k of Object.keys(a) as (keyof typeof a)[]) {
    if (k === 'm') {
      if (a.m.id !== b.m.id || a.m.body !== b.m.body || a.m.author !== b.m.author || a.m.time !== b.m.time || a.m.day !== b.m.day) return false
    } else if (a[k] !== b[k]) return false
  }
  return true
}

function formatDay(day: string) {
  const d = new Date(`${day}T12:00:00`)
  const today = new Date()
  const y = new Date(today)
  y.setDate(today.getDate() - 1)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  return same(d, today) ? 'Today' : same(d, y) ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
}
