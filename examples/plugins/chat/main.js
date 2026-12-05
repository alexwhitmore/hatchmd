// Chat: channels of messages, kept as notes in the vault.
//
// A complete Hatch community plugin, written to be read and copied. It uses each of the
// app-building hooks once:
//   ctx.ui.addView      a screen of its own (one per channel)
//   ctx.live.channel    "someone posted" and "someone is typing", as it happens
//   ctx.vaultWrite      messages are appended to a note, safely
//   ctx.agent           the AI chat can read and post messages
//
// Plain ES module, no build step, no imports. Copy this folder to .hatch/plugins/chat
// in a vault and turn it on in Settings, Plugins. AGENTS.md beside it has the note format.

// -- The note format -------------------------------------------------------------------
//
// One note per channel per day: Chat/<channel>/<YYYY-MM-DD>.md
//
//   ###### Alex · 14:02 ^m-3k2j9a
//
//   Shipping the footer fix today, see [[Fix the footer]].

const FOLDER = 'Chat'
const HEADER = /^###### (.+?) · (\d{1,2}:\d{2}) \^(m-[a-z0-9]+)\s*$/
const CHANNEL = /^[a-z0-9][a-z0-9-]{0,39}$/
const DAYS_SHOWN = 7

const pad = (n) => String(n).padStart(2, '0')
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const now = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const newId = () => `m-${Date.now().toString(36).slice(-5)}${Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')}`
const dayPath = (channel, day) => `${FOLDER}/${channel}/${day}.md`

/** The messages in one day's note, oldest first */
function parseDay(text, day) {
  const out = []
  let cur = null
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const m = HEADER.exec(line)
    if (m) {
      if (cur) out.push(cur)
      cur = { id: m[3], author: m[1], time: m[2], day, body: '' }
    } else if (cur) cur.body += `${line}\n`
  }
  if (cur) out.push(cur)
  for (const msg of out) msg.body = msg.body.trim()
  return out
}

/** One message as note text. A body line that looks like a header gets a backslash */
function formatMessage({ author, body }) {
  const name = String(author).replace(/[\r\n]+/g, ' ').replace(/ · /g, ' - ').trim() || 'Someone'
  const text = String(body).trim().split('\n').map((l) => (l.startsWith('###### ') ? `\\${l}` : l)).join('\n')
  return `\n###### ${name} · ${now()} ^${newId()}\n\n${text}\n`
}

// -- The plugin -------------------------------------------------------------------------

export default {
  activate(ctx) {
    const me = () => ctx.settings.get('name', 'Me')

    /** Every channel in the vault: the folders under Chat/, plus "general" */
    const channels = () => {
      const names = new Set(['general'])
      for (const n of ctx.vault.notes()) {
        const m = /^Chat\/([^/]+)\/\d{4}-\d{2}-\d{2}\.md$/.exec(n.path)
        if (m) names.add(m[1])
      }
      return [...names].sort()
    }

    /** The last few days of a channel, oldest first */
    const recent = async (channel) => {
      const days = ctx.vault
        .notes()
        .map((n) => n.path)
        .filter((p) => p.startsWith(`${FOLDER}/${channel}/`) && /\/\d{4}-\d{2}-\d{2}\.md$/.test(p))
        .sort()
        .slice(-DAYS_SHOWN)
      const out = []
      for (const path of days) out.push(...parseDay(await ctx.vault.read(path), path.slice(-13, -3)))
      return out
    }

    /** Post a message: append it to today's note, then tell everyone in the channel */
    const post = async (channel, body, author = me()) => {
      if (!CHANNEL.test(channel)) throw new Error('Channel names are lowercase letters, numbers and dashes')
      if (!String(body).trim()) throw new Error('The message is empty')
      await ctx.vaultWrite.append(dayPath(channel, today()), formatMessage({ author, body }))
      live(channel).send({ type: 'posted' })
    }

    // One live channel per chat channel, opened when first needed
    const rooms = new Map()
    const live = (channel) => {
      if (!rooms.has(channel)) rooms.set(channel, ctx.live.channel(channel))
      return rooms.get(channel)
    }

    ctx.ui.addView({
      id: 'channel',
      title: 'Chat',
      icon: '💬',
      render(el, { arg }) {
        const channel = CHANNEL.test(arg) ? arg : 'general'
        el.innerHTML = `
          <style>${CSS}</style>
          <div class="chat">
            <nav class="chat-channels" aria-label="Channels"></nav>
            <section class="chat-main" aria-label="#${channel}">
              <header class="chat-head"><h1>#${channel}</h1><span class="chat-peers muted"></span></header>
              <ol class="chat-messages" aria-live="polite"></ol>
              <p class="chat-typing muted" aria-live="polite"></p>
              <div class="chat-compose">
                <label class="visually-hidden" for="chat-text">Message #${channel}</label>
                <textarea id="chat-text" rows="2" placeholder="Message #${channel}"></textarea>
                <button type="button" class="chat-send">Send</button>
              </div>
            </section>
          </div>`
        const $ = (s) => el.querySelector(s)
        const list = $('.chat-messages')
        const text = $('#chat-text')

        // The channel list: one button per channel, the open one marked
        const drawChannels = () => {
          const nav = $('.chat-channels')
          nav.replaceChildren(
            ...channels().map((c) => {
              const b = document.createElement('button')
              b.type = 'button'
              b.textContent = `# ${c}`
              if (c === channel) b.setAttribute('aria-current', 'page')
              b.onclick = () => ctx.ui.openView('channel', c)
              return b
            }),
          )
        }

        // Messages, drawn with textContent only: nothing a message says can run
        const draw = async () => {
          const msgs = await recent(channel)
          const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40
          list.replaceChildren(
            ...msgs.map((m) => {
              const li = document.createElement('li')
              const head = document.createElement('div')
              head.className = 'chat-meta'
              const who = document.createElement('strong')
              who.textContent = m.author
              const when = document.createElement('span')
              when.className = 'muted'
              when.textContent = m.day === today() ? m.time : `${m.day} ${m.time}`
              head.append(who, when)
              const body = document.createElement('p')
              body.textContent = m.body
              li.append(head, body)
              return li
            }),
          )
          if (!msgs.length) list.innerHTML = '<li class="muted">No messages yet. Say hello.</li>'
          if (atEnd) list.scrollTop = list.scrollHeight
          drawChannels()
        }

        // Live: others post (redraw) or type (show it for a few seconds)
        const room = live(channel)
        let typingTimer = 0
        const subs = [
          room.on((data, from) => {
            if (data?.type === 'posted') void draw()
            if (data?.type === 'typing') {
              $('.chat-typing').textContent = `${data.name || from.name} is typing…`
              clearTimeout(typingTimer)
              typingTimer = setTimeout(() => ($('.chat-typing').textContent = ''), 4000)
            }
          }),
          room.onPeers((peers) => ($('.chat-peers').textContent = peers.length > 1 ? `${peers.length} here` : '')),
          // A sync or an agent wrote a message: the vault changed, so redraw
          ctx.vault.on(() => void draw()),
        ]

        let lastTyping = 0
        text.addEventListener('input', () => {
          if (Date.now() - lastTyping < 2000) return
          lastTyping = Date.now()
          room.send({ type: 'typing', name: me() })
        })
        // Forms never submit inside a plugin's sandbox: the button and Enter send.
        // Shift+Enter makes a new line
        text.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void send()
          }
        })
        $('.chat-send').addEventListener('click', () => void send())
        const send = async () => {
          const body = text.value
          if (!body.trim()) return
          text.value = ''
          try {
            await post(channel, body)
            await draw()
          } catch (err) {
            text.value = body
            ctx.workspace.notify(err.message, { kind: 'error' })
          }
        }

        void draw()
        text.focus()
        return () => {
          clearTimeout(typingTimer)
          for (const s of subs) s.dispose()
        }
      },
    })

    ctx.ui.addCommand({ id: 'open', title: 'Open team chat', icon: '💬', run: () => ctx.ui.openView('channel', 'general') })

    ctx.ui.addSettingsTab({
      id: 'options',
      title: 'Chat',
      render(el) {
        el.innerHTML = '<label>Your name in chat <input id="name" /></label>'
        const input = el.querySelector('#name')
        input.value = me()
        input.addEventListener('change', () => ctx.settings.set('name', input.value.trim() || 'Me'))
      },
    })

    // -- What the AI chat can do ---------------------------------------------------------

    ctx.agent.addInstructions('Team chat lives in Chat/<channel>/<YYYY-MM-DD>.md, one note per channel per day. Use chat__read_channel to read it and chat__post_message to post. Never edit chat notes directly.')

    ctx.agent.addTool({
      name: 'read_channel',
      description: 'Read the last week of messages in a chat channel, oldest first.',
      parameters: { type: 'object', properties: { channel: { type: 'string', description: 'Channel name, like "general"' } }, required: ['channel'] },
      run: async ({ channel }) => {
        const msgs = await recent(String(channel))
        return msgs.length ? msgs.map((m) => `${m.day} ${m.time} ${m.author}: ${m.body}`).join('\n') : `No messages in #${channel} yet.`
      },
    })

    ctx.agent.addTool({
      name: 'post_message',
      description: 'Post a message to a chat channel, as the AI.',
      parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } }, required: ['channel', 'text'] },
      run: async ({ channel, text }) => {
        await post(String(channel), String(text), 'AI')
        return `Posted to #${channel}.`
      },
    })
  },
}

// Theme tokens come into the frame as CSS variables, so this matches light and dark.
const CSS = `
.chat { display: flex; height: 100%; }
.chat-channels { width: 180px; flex: none; padding: 12px 8px; border-right: 1px solid var(--h-border); display: flex; flex-direction: column; gap: 2px; overflow: auto; }
.chat-channels button { text-align: left; border: 0; background: none; box-shadow: none; }
.chat-channels button:hover { background: var(--h-surface-hover); }
.chat-channels button[aria-current] { background: var(--h-accent-soft); color: var(--h-accent-text, var(--h-text)); }
.chat-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.chat-head { display: flex; align-items: baseline; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--h-border); }
.chat-head h1 { font-size: 15px; margin: 0; }
.chat-messages { flex: 1; overflow: auto; list-style: none; margin: 0; padding: 12px 16px; display: flex; flex-direction: column; gap: 12px; }
.chat-meta { display: flex; gap: 8px; align-items: baseline; }
.chat-messages p { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.chat-typing { min-height: 1.5em; margin: 0; padding: 0 16px; }
.chat-compose { display: flex; gap: 8px; padding: 8px 16px 16px; }
.chat-compose textarea { flex: 1; resize: none; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 600px) { .chat-channels { display: none; } }
`
