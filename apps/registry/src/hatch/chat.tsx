'use client'

import { useChannel, useWebMcpTools } from '@hatch/react'
import { useEffect, useRef, useState } from 'react'

/**
 * A chat channel. Each day's messages are one Markdown note in
 * Chat/<channel>/, so an agent can read the channel and post to it. Shows
 * who's typing, in your other tabs or (with a server transport) anywhere.
 *
 * The AI built into the browser can read the channel and post to it (WebMCP
 * tools `chat_read` and `chat_post`). With two chats on a page, give each its
 * own `agentName`.
 */
export function Chat({ channel, className = '', agentName = 'chat' }: { channel: string; className?: string; agentName?: string }) {
  const { messages, send, typing, notifyTyping, hasOlder, loadOlder } = useChannel(channel)
  useWebMcpTools([
    {
      name: `${agentName}_read`,
      description: `The latest messages in #${channel}, oldest first.`,
      inputSchema: { type: 'object', properties: { last: { type: 'integer', minimum: 1, maximum: 200, description: 'How many. 30 unless you say' } } },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: (input: { last?: number }) =>
        (messages ?? []).slice(-Math.max(1, Math.min(200, Math.floor(Number(input.last) || 30)))).map(({ author, day, time, body }) => ({ author, day, time, body })),
    },
    {
      name: `${agentName}_post`,
      description: `Post a message to #${channel} as the person using this page.`,
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      execute: async (input: { text: string }) => {
        await send(input.text)
        return 'Posted'
      },
    },
  ])
  const [text, setText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  // Follow new messages while you're at the bottom; reading further up, stay put. Only this list scrolls, never the page
  const atEnd = useRef(true)
  const last = messages?.at(-1)?.id
  useEffect(() => {
    const el = scroller.current
    if (el && atEnd.current) el.scrollTop = el.scrollHeight
  }, [last])
  const post = () => {
    if (!text.trim()) return
    void send(text)
    setText('')
  }
  return (
    <section aria-label={`#${channel}`} className={`flex min-h-0 flex-col rounded-xl border bg-card text-card-foreground ${className}`}>
      <header className="border-b px-4 py-3 text-sm font-medium">#{channel}</header>
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
      >
        {hasOlder ? (
          <button type="button" onClick={loadOlder} className="mb-3 text-xs text-muted-foreground hover:text-foreground">
            Show older messages
          </button>
        ) : null}
        <ol role="log" aria-label={`Messages in #${channel}`} className="flex flex-col gap-3">
          {messages?.map((m) => (
            <li key={m.id} className="text-sm">
              <span className="font-medium">{m.author}</span> <time className="text-xs text-muted-foreground">{m.time}</time>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
      </div>
      <p aria-live="polite" className="h-5 px-4 text-xs text-muted-foreground">
        {typing.length === 1 ? `${typing[0]} is typing` : typing.length ? `${typing.join(' and ')} are typing` : ''}
      </p>
      <div className="flex gap-2 border-t p-3">
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            if (e.target.value.trim()) notifyTyping()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) post()
          }}
          placeholder={`Message #${channel}`}
          aria-label={`Message #${channel}`}
          className="h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <button type="button" onClick={post} disabled={!text.trim()} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          Send
        </button>
      </div>
    </section>
  )
}
