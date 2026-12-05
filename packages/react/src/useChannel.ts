import { type Message, threadPath } from '@hatch/team-model'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useHatch, useLive } from './provider.tsx'
import { useVaultVersion } from './useVaultVersion.ts'

/** How long someone shows as typing after their last key */
const TYPING_FOR = 4000
/** Typing goes out at most this often while keys go down */
const TYPING_EVERY = 1500

export interface Channel {
  /** Oldest first. Null until the first read lands */
  messages: Message[] | null
  /** Post as you. Resolves once it's in the note */
  send(text: string): Promise<Message>
  /** Change one of your messages */
  edit(m: Message, text: string): Promise<void>
  /** Take one of your messages out */
  remove(m: Message): Promise<void>
  /** Others typing here now, by name */
  typing: string[]
  /** Call on each key in your composer: others see you typing, a little at a time */
  notifyTyping(): void
  /** How many replies each message with a thread has */
  threadCounts: Map<string, number>
  /** There are days before the ones read */
  hasOlder: boolean
  /** Read two more weeks back */
  loadOlder(): void
}

export interface ChannelOptions {
  /** How many days with messages to read at first. 7 unless you say */
  days?: number
}

/**
 * Typing, shared by a channel and its threads: who's typing where, and a way to
 * say you are. Typing in a thread shows in the thread, not the channel.
 */
function useTyping(channel: string, thread: string | undefined) {
  const { me } = useHatch()
  // Other tabs as the same person count too: the transport never hears itself
  const [who, setWho] = useState<ReadonlyMap<string, { until: number; thread?: string }>>(new Map())
  const send = useLive(`chat:${channel}`, (h) => {
    if (h.t === 'typing') setWho((m) => new Map(m).set(h.by, { until: Date.now() + TYPING_FOR, thread: h.thread }))
    if (h.t === 'idle')
      setWho((m) => {
        if (!m.has(h.by)) return m
        const next = new Map(m)
        next.delete(h.by)
        return next
      })
  })
  // Names drop off once they go quiet
  useEffect(() => {
    if (!who.size) return
    const soonest = Math.min(...[...who.values()].map((w) => w.until))
    const t = setTimeout(
      () =>
        setWho((m) => {
          const now = Date.now()
          const next = new Map([...m].filter(([, w]) => w.until > now))
          return next.size === m.size ? m : next
        }),
      Math.max(0, soonest - Date.now()) + 50,
    )
    return () => clearTimeout(t)
  }, [who])
  const last = useRef(0)
  const notifyTyping = useCallback(() => {
    const now = Date.now()
    if (!me || now - last.current < TYPING_EVERY) return
    last.current = now
    send({ t: 'typing', by: me, ...(thread ? { thread } : {}) })
  }, [me, send, thread])
  // Sent: no longer typing. The post itself reaches the others as a change to the vault (see HatchProvider)
  const posted = useCallback(() => {
    last.current = 0
    send({ t: 'idle', by: me })
  }, [me, send])
  const typing = useMemo(
    () =>
      [...who]
        .filter(([, w]) => w.thread === thread)
        .map(([name]) => name)
        .sort(),
    [who, thread],
  )
  return { typing, notifyTyping, posted }
}

/**
 * A chat channel kept as notes: one note per day in Chat/<channel>/, read a
 * week at a time, with who's typing.
 *
 *   const { messages, send, typing, notifyTyping } = useChannel('general')
 */
export function useChannel(name: string, { days = 7 }: ChannelOptions = {}): Channel {
  const { team, me } = useHatch()
  const version = useVaultVersion()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [shown, setShown] = useState(days)
  useEffect(() => {
    let live = true
    // Each day is parsed again only when its note changed, so this is cheap on every change
    void team.messages(name, shown).then((m) => live && setMessages(m))
    return () => void (live = false)
  }, [team, name, shown, version])
  const threadCounts = useMemo(() => team.threadCounts(name), [team, name, version])
  const hasOlder = useMemo(() => team.days(name).length > shown, [team, name, shown, version])
  const { typing, notifyTyping, posted } = useTyping(name, undefined)
  const send = useCallback(
    async (text: string) => {
      const m = await team.post(name, me, text)
      posted()
      return m
    },
    [team, name, me, posted],
  )
  const edit = useCallback(
    async (m: Message, text: string) => {
      await team.editMessage(name, m, text)
      posted()
    },
    [team, name, posted],
  )
  const remove = useCallback(
    async (m: Message) => {
      await team.editMessage(name, m, null)
      posted()
    },
    [team, name, posted],
  )
  const loadOlder = useCallback(() => setShown((d) => d + 14), [])
  return { messages, send, edit, remove, typing, notifyTyping, threadCounts, hasOlder, loadOlder }
}

export interface Thread {
  /** Replies, oldest first. Null until the first read lands */
  replies: Message[] | null
  /** The thread has a note already (someone replied) */
  started: boolean
  /**
   * Reply as you. `rootDay` is the day of the message answered: a new
   * thread's note links back to it
   */
  send(text: string, rootDay: string | null): Promise<Message>
  edit(m: Message, text: string): Promise<void>
  remove(m: Message): Promise<void>
  typing: string[]
  notifyTyping(): void
}

/**
 * The replies to one message, kept in Chat/<channel>/Threads/<id>.md
 *
 * @param channel The channel the message is in
 * @param id The message's id (m-...)
 */
export function useThread(channel: string, id: string): Thread {
  const { team, me } = useHatch()
  const version = useVaultVersion()
  const [replies, setReplies] = useState<Message[] | null>(null)
  useEffect(() => {
    let live = true
    void team.thread(channel, id).then((m) => live && setReplies(m))
    return () => void (live = false)
  }, [team, channel, id, version])
  const started = useMemo(() => team.vault.has(threadPath(channel, id)), [team, channel, id, version])
  const { typing, notifyTyping, posted } = useTyping(channel, id)
  const send = useCallback(
    async (text: string, rootDay: string | null) => {
      const m = await team.post(channel, me, text, { id, day: rootDay })
      posted()
      return m
    },
    [team, channel, id, me, posted],
  )
  const edit = useCallback(
    async (m: Message, text: string) => {
      await team.editMessage(channel, m, text, id)
      posted()
    },
    [team, channel, id, posted],
  )
  const remove = useCallback(
    async (m: Message) => {
      await team.editMessage(channel, m, null, id)
      posted()
    },
    [team, channel, id, posted],
  )
  return { replies, started, send, edit, remove, typing, notifyTyping }
}
