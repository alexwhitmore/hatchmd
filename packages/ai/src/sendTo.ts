/**
 * Send a note, or a part of it, to an AI assistant the person already uses:
 * a chat app, a coding agent on this computer, or any assistant through the
 * clipboard. Hatch never talks to these assistants itself and never sees
 * their sign-in. It writes a prompt and opens the person's own app with it
 * waiting in the message box, where they read it and press send.
 *
 * Each link below was checked against the app's own docs or by opening it
 * (December 2026). Links that send at once without the person pressing send
 * are left out, so a note never leaves before its owner sees the prompt.
 */

/** Where an assistant runs. `chat`: a chat app or site. `agent`: a coding agent that opens in the vault's folder and reads the note itself */
export type AssistantKind = 'chat' | 'agent'

export interface Assistant {
  id: string
  label: string
  kind: AssistantKind
  /** What a row under its name says */
  hint: string
  /** Opens an app installed on this computer, through its own link scheme. Leave out on phones */
  app?: boolean
  /** Takes a folder to open in, so it reads the note from disk instead of from the prompt */
  folder?: boolean
  /** The longest prompt it takes, in characters, before encoding */
  maxPrompt: number
  /** The longest the prompt may be once encoded for its link. Left out: no limit beyond maxPrompt */
  maxLink?: number
  /** The address that opens it with `prompt` in the message box. Null when it has none: the prompt goes on the clipboard and `open` opens it */
  link(prompt: string, folder?: string): string | null
  /** Where to go when the prompt travels on the clipboard */
  open?: string
}

/** Keep a web link a size every browser and server takes, counted encoded */
const WEB_MAX = 7000
/** App links go through the system, which takes far more. The desktop app refuses anything past 20,000 */
const APP_MAX = 15000

const q = (base: string, params: Record<string, string | undefined>) => {
  const s = Object.entries(params)
    .filter((e): e is [string, string] => !!e[1])
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')
  return s ? `${base}?${s}` : base
}

/**
 * The assistants Hatch knows. Order is the menu's order: chats first, then
 * agents. Anything else works through "Copy for any AI" or a link of the
 * person's own (`customAssistant`).
 */
export const ASSISTANTS: readonly Assistant[] = [
  // Claude's desktop app takes claude://claude.ai/... and opens the same page as the site
  { id: 'claude', label: 'Claude', kind: 'chat', hint: 'New chat in Claude', maxPrompt: Infinity, maxLink: WEB_MAX, link: (p) => q('https://claude.ai/new', { q: p }) },
  {
    id: 'claude-app',
    label: 'Claude app',
    kind: 'chat',
    hint: 'New chat in the Claude desktop app',
    app: true,
    maxPrompt: Infinity,
    maxLink: APP_MAX,
    link: (p) => q('claude://claude.ai/new', { q: p }),
  },
  // chatgpt.com/?prompt= fills the box and waits for send
  { id: 'chatgpt', label: 'ChatGPT', kind: 'chat', hint: 'New chat in ChatGPT', maxPrompt: Infinity, maxLink: WEB_MAX, link: (p) => q('https://chatgpt.com/', { prompt: p }) },
  // grok.com/?q= asks "Send this message?" first
  { id: 'grok', label: 'Grok', kind: 'chat', hint: 'New chat in Grok', maxPrompt: Infinity, maxLink: WEB_MAX, link: (p) => q('https://grok.com/', { q: p }) },
  // Gemini has no link that fills its box
  { id: 'gemini', label: 'Gemini', kind: 'chat', hint: 'Copies the prompt and opens Gemini', maxPrompt: Infinity, link: () => null, open: 'https://gemini.google.com/app' },
  // code.claude.com/docs/en/deep-links: q up to 5,000 characters, cwd an absolute path, never sent until Enter
  {
    id: 'claude-code',
    label: 'Claude Code',
    kind: 'agent',
    hint: 'New session in this vault',
    app: true,
    folder: true,
    maxPrompt: 5000,
    maxLink: APP_MAX,
    link: (p, f) => q('claude-cli://open', { cwd: f, q: p }),
  },
  // Codex in the ChatGPT desktop app: codex://new takes prompt and path, and waits for send
  {
    id: 'codex',
    label: 'Codex',
    kind: 'agent',
    hint: 'New thread in this vault',
    app: true,
    folder: true,
    maxPrompt: 5000,
    maxLink: APP_MAX,
    link: (p, f) => q('codex://new', { prompt: p, path: f }),
  },
  // cursor.com/docs/reference/deeplinks: 8,000 characters for the whole link, and the person confirms the prompt
  { id: 'cursor', label: 'Cursor', kind: 'agent', hint: 'New chat in Cursor', app: true, maxPrompt: Infinity, maxLink: 7500, link: (p) => q('cursor://anysphere.cursor-deeplink/prompt', { text: p }) },
]

/** The longest custom link Hatch opens */
const CUSTOM_MAX = 2000

/**
 * An assistant from a link the person typed in Settings, with `{prompt}`
 * where the prompt goes ("https://chat.example.com/?q={prompt}"). Only web
 * addresses: a link to an app could start anything on the computer. Null when
 * the link isn't one.
 */
export function customAssistant(label: string, template: string): Assistant | null {
  const t = template.trim()
  if (t.length > CUSTOM_MAX || !t.includes('{prompt}')) return null
  let url: URL
  try {
    url = new URL(t.replace(/\{prompt\}/g, 'x'))
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname))) return null
  const name = label.trim().slice(0, 40) || url.hostname
  return { id: 'custom', label: name, kind: 'chat', hint: `New chat in ${name}`, maxPrompt: Infinity, maxLink: WEB_MAX - t.length, link: (p) => t.replace(/\{prompt\}/g, encodeURIComponent(p)) }
}

/** What goes to the assistant */
export interface SendRequest {
  /** The note's path in the vault ("Meetings/Sam.md") */
  path: string
  /** Its title, as the app shows it */
  title: string
  /** Its Markdown */
  text: string
  /** The selected text, when the person sent a part of the note */
  selection?: string
  /** What they want to talk about, if they typed it */
  ask?: string
}

/** The prompt, and whether the note had to be cut to fit the link */
export interface SendPrompt {
  prompt: string
  /** The note was too long for the link. The whole prompt goes on the clipboard too */
  cut: boolean
  /** The whole prompt, uncut */
  full: string
}

const quote = (s: string) =>
  s
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')

/** The front matter is for Hatch, not for the conversation. Only a real block: every line a key, a list item or blank */
const body = (text: string) => {
  const m = /^---\r?\n((?:.*\r?\n)*?)---\r?\n?/.exec(text)
  return (m && m[1]!.split(/\r?\n/).every((l) => !l.trim() || /^([\w-]+\s*:|\s+|-\s)/.test(l)) ? text.slice(m[0].length) : text).trim()
}

/**
 * The first `n` characters, ending at a word when one ends near there, and
 * never in the middle of an emoji (half a surrogate pair can't be put in a link)
 */
const cut = (s: string, n: number) => {
  if (s.length <= n) return s
  let t = s.slice(0, Math.max(0, n))
  if (/[\uD800-\uDBFF]$/.test(t)) t = t.slice(0, -1)
  const word = t.replace(/\s+\S*$/, '')
  return t.length - word.length < 40 ? word : t
}

/** The longest part of `s` (from 0 to its length) for which `ok` holds, found by halving */
const longest = (s: string, ok: (n: number) => boolean) => {
  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ok(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * The prompt for one assistant. An agent opens in the vault's folder, so it
 * gets the note's path and reads it itself, and it is told where to write
 * back. A chat gets the note's text and the note's path for when it has
 * Hatch's tools (MCP).
 *
 * It fits the assistant's link: first the note is cut, then the selection.
 * The person's ask and the line about leaving the note alone always go.
 * Links count encoded characters, so a note in Cyrillic or with emoji fits too.
 */
export function sendPrompt(a: Pick<Assistant, 'kind' | 'folder' | 'maxPrompt' | 'maxLink' | 'label'>, r: SendRequest): SendPrompt {
  const ask = r.ask?.trim()
  const sel = r.selection?.trim() ?? ''
  const agent = a.kind === 'agent'
  const note = agent ? '' : body(r.text)
  const intro = agent
    ? a.folder
      ? `I'm writing the note "${r.title}" (${r.path} in this folder, my Hatch vault).`
      : `I'm writing the note "${r.title}" in my Hatch vault (${r.path}).`
    : `I'm writing a note called "${r.title}".`
  const said =
    ask || (agent ? (sel ? "Read the note for context, then let's talk this through." : "Read it, then let's talk it through.") : sel ? "Let's talk this through." : "Let's talk it through.")
  const tail = agent
    ? `Don't change the note unless I ask. When I ask you to save something, add it to the end of ${r.path} under a heading "From ${a.label}", and keep everything else in the file as it is.`
    : `If you have Hatch's tools, the note is "${r.path}" in my vault: read it there, and when I ask you to save something, add it to the end of the note with append_to_note.`
  const build = (part: string, text: string) =>
    [intro, ...(part ? ['', 'This is the part I want to talk about:', quote(part)] : []), '', said, ...(text ? ['', 'The note, for context:', '', '"""', text, '"""'] : []), '', tail].join('\n')
  const maxLink = a.maxLink ?? Infinity
  const fits = (p: string) => p.length <= a.maxPrompt && (maxLink === Infinity || encodeURIComponent(p).length <= maxLink)
  const full = build(sel, note)
  if (fits(full)) return { prompt: full, cut: false, full }
  const NOTE_CUT = '\n\n(The rest of the note is on my clipboard.)'
  const SEL_CUT = ' (cut short, the whole of it is on my clipboard)'
  // The note first, keeping as much as fits
  const keep = note ? longest(note, (n) => fits(build(sel, cut(note, n) + NOTE_CUT))) : 0
  if (keep > 200) return { prompt: build(sel, cut(note, keep) + NOTE_CUT), cut: true, full }
  // Then the selection
  const fit = sel ? longest(sel, (n) => fits(build(cut(sel, n) + SEL_CUT, ''))) : 0
  const prompt = fit > 0 ? build(cut(sel, fit) + SEL_CUT, '') : build('', '')
  return {
    prompt: fits(prompt)
      ? prompt
      : cut(
          prompt,
          longest(prompt, (n) => fits(cut(prompt, n))),
        ),
    cut: true,
    full,
  }
}

/** The assistants this device can open: apps only where there are apps to open */
export function assistantsFor(platform: 'web' | 'desktop' | 'mobile', os: string): Assistant[] {
  const desktopOs = os === 'mac' || os === 'windows' || os === 'linux'
  // Outside the desktop app there is no folder to open, so an agent starts wherever it likes
  const list = platform === 'desktop' ? ASSISTANTS : ASSISTANTS.map((a) => (a.folder ? { ...a, hint: `New ${a.id === 'codex' ? 'thread' : 'session'} in ${a.label}` } : a))
  return list.filter((a) => {
    if (a.id === 'claude-app') return platform === 'desktop' && os !== 'linux'
    if (a.id === 'codex') return desktopOs && os !== 'linux'
    if (a.app) return desktopOs && platform !== 'mobile'
    return true
  })
}

/**
 * The links the desktop app may hand to the system for an assistant, checked
 * in the main process, with the only parameters each takes. Anything else is
 * refused, whatever the page asks for.
 */
export const APP_LINKS: readonly { protocol: string; host: string; path: string; params: readonly string[]; folder?: string }[] = [
  { protocol: 'claude:', host: 'claude.ai', path: '/new', params: ['q'] },
  { protocol: 'claude-cli:', host: 'open', path: '', params: ['q', 'cwd'], folder: 'cwd' },
  { protocol: 'codex:', host: 'new', path: '', params: ['prompt', 'path'], folder: 'path' },
  { protocol: 'cursor:', host: 'anysphere.cursor-deeplink', path: '/prompt', params: ['text'] },
]

/**
 * An assistant link the desktop app may open, rebuilt from its parsed parts
 * so nothing but the known parameters, encoded, reaches the system. Null for
 * anything else: another scheme or path, an unknown or repeated parameter, a
 * folder `isFolder` doesn't accept, or a link too long.
 */
export function safeAppLink(raw: unknown, isFolder: (path: string) => boolean = () => true): string | null {
  if (typeof raw !== 'string' || raw.length > 20_000) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.username || u.password || u.port || u.hash) return null
  const l = APP_LINKS.find((x) => x.protocol === u.protocol && x.host === u.host && (u.pathname === x.path || (x.path === '' && u.pathname === '/')))
  if (!l) return null
  const keys = [...u.searchParams.keys()]
  if (keys.some((k) => !l.params.includes(k)) || new Set(keys).size !== keys.length) return null
  const folder = l.folder ? u.searchParams.get(l.folder) : null
  if (folder !== null && !isFolder(folder)) return null
  const query = keys.map((k) => `${k}=${encodeURIComponent(u.searchParams.get(k)!)}`).join('&')
  return `${l.protocol}//${l.host}${l.path}${query ? `?${query}` : ''}`
}

/** True for a link the desktop app may hand to the system (see `safeAppLink`) */
export const isAppLink = (raw: unknown): boolean => safeAppLink(raw) !== null
