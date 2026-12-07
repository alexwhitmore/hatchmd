import { assistantsFor, customAssistant, sendPrompt, type Assistant } from '@hatch/ai'
import type { Store } from '../store.ts'

/**
 * Send to AI: the open note, or the text selected in it, goes to an
 * assistant the person already uses (see `@hatch/ai` sendTo.ts). Hatch writes
 * the prompt and opens their app with it in the message box. Nothing is sent
 * until they press send there, and nothing goes through Hatch.
 */

/** What Settings, AI keeps about Send to AI on this device */
export interface SendToPrefs {
  /** Assistants taken out of the menu */
  hidden: string[]
  /** A link of the person's own, with {prompt} where the prompt goes */
  custom?: { label: string; link: string }
  /** The one used last, first in the menu next time */
  last?: string
}

const KEY = 'ai:sendTo'

export const sendToPrefs = (store: Store): SendToPrefs => {
  const p = store.platform.settings.get<Partial<SendToPrefs> | null>(KEY, null)
  return {
    hidden: Array.isArray(p?.hidden) ? p.hidden.filter((x) => typeof x === 'string') : [],
    ...(p?.custom && typeof p.custom.link === 'string' ? { custom: { label: String(p.custom.label ?? ''), link: p.custom.link } } : {}),
    ...(typeof p?.last === 'string' ? { last: p.last } : {}),
  }
}

export const setSendToPrefs = (store: Store, patch: Partial<SendToPrefs>) => store.platform.settings.set(KEY, { ...sendToPrefs(store), ...patch })

/** Every assistant this device can open, the person's own link last. Hidden ones too, for Settings */
export function allAssistants(store: Store): Assistant[] {
  // An older desktop shell can't open app links: its window blocks every navigation
  const list = assistantsFor(store.platform.kind, store.platform.os).filter((a) => !(a.app && store.platform.kind === 'desktop' && !store.platform.openApp))
  const c = sendToPrefs(store).custom
  const own = c ? customAssistant(c.label, c.link) : null
  return own ? [...list, own] : list
}

/** The menu's assistants: shown ones, the last used first */
export function menuAssistants(store: Store): Assistant[] {
  const p = sendToPrefs(store)
  const shown = allAssistants(store).filter((a) => !p.hidden.includes(a.id))
  const last = shown.find((a) => a.id === p.last)
  return last ? [last, ...shown.filter((a) => a !== last)] : shown
}

/** The text selected in the open note, as it reads (not Markdown) */
function selectedText(store: Store): string {
  const ed = store.editor
  const path = store.activeFile()
  if (!ed || ed.view.isDestroyed || !path || !store.holds(path)) return ''
  const { from, to } = ed.view.state.selection
  return from === to ? '' : ed.view.state.doc.textBetween(from, to, '\n').trim()
}

/** The open note's folder on this computer, for agents that open in it. Only the desktop app has one */
const vaultFolder = (store: Store): string | undefined => {
  const loc = store.state.vaultLocation
  return store.platform.kind === 'desktop' && loc && /^(\/|[A-Za-z]:\\)/.test(loc) ? loc : undefined
}

/**
 * The open note's Markdown, straight from the editor, so what was typed a
 * moment ago goes too. Read synchronously: a browser lets a page open a tab
 * or copy only right after the click, never after waiting on a file.
 */
async function noteText(store: Store, path: string): Promise<string> {
  const ed = store.editor
  if (ed && !ed.view.isDestroyed && store.holds(path)) return ed.getMarkdown()
  return store.state.vault!.read(path).catch(() => '')
}

/**
 * Write the prompt for `assistant` and open it. The selection goes when there
 * is one (or `selection` when the caller already took it). When the note is
 * too long for the link, or the assistant has no link that fills its box,
 * the whole prompt goes on the clipboard and Hatch says so.
 */
export function sendToAssistant(store: Store, assistant: Assistant, selection = selectedText(store)): void {
  const path = store.activeFile()
  const vault = store.state.vault
  if (!path?.endsWith('.md') || !vault) return store.notify('Open a note to send it.')
  // The editor answers at once, so the tab and the copy below still count as part of the click
  const held = store.editor && !store.editor.view.isDestroyed && store.holds(path)
  const go = (text: string) => {
    const title = vault.get(path)?.name ?? path.split('/').pop()!.replace(/\.md$/, '')
    const folder = assistant.folder ? vaultFolder(store) : undefined
    // Without its folder an agent can't read the note, so it gets the note's text like a chat does
    const shape = assistant.folder && !folder ? { ...assistant, kind: 'chat' as const } : assistant
    const p = sendPrompt(shape, { path, title, text, selection })
    setSendToPrefs(store, { last: assistant.id })
    const link = assistant.link(p.prompt, folder)
    const copy =
      !link || p.cut
        ? navigator.clipboard?.writeText(p.full).then(
            () => true,
            () => false,
          )
        : null
    if (!link) {
      if (assistant.open) openLink(store, assistant.open)
      void copy?.then((ok) => store.notify(ok ? `Prompt copied. Paste it into ${assistant.label}.` : `Hatch couldn't copy the prompt for ${assistant.label}.`, ok ? 'info' : 'error'))
      return
    }
    openLink(store, link)
    void copy?.then((ok) => ok && store.notify(`The note is long, so the whole prompt is copied too. Paste it if ${assistant.label} needs more.`))
  }
  const fail = () => store.notify(`Hatch couldn't open ${assistant.label}.`, 'error')
  try {
    if (held) go(store.editor!.getMarkdown())
    else void noteText(store, path).then(go).catch(fail)
  } catch {
    fail()
  }
}

/** A prompt's length in a link. A lone surrogate can't be encoded: it counts as too long rather than throwing */
const encoded = (p: string) => {
  try {
    return encodeURIComponent(p).length
  } catch {
    return Infinity
  }
}

/**
 * Open an agent with a prompt Hatch wrote for something other than a note,
 * like a session's hand-off. `build` makes the prompt as long as `fits`
 * allows. Without a link that fills the box, the prompt goes on the clipboard.
 */
export function openAgentWith(store: Store, assistant: Assistant, build: (fits: (prompt: string) => boolean) => string, folder?: string): void {
  const fits = (p: string) => p.length <= assistant.maxPrompt && (assistant.maxLink === undefined || encoded(p) <= assistant.maxLink)
  let link: string | null
  let prompt: string
  try {
    prompt = build(fits)
    link = assistant.link(prompt, folder)
  } catch {
    return store.notify(`Hatch couldn't open ${assistant.label}.`, 'error')
  }
  if (link) return openLink(store, link)
  if (assistant.open) openLink(store, assistant.open)
  void navigator.clipboard?.writeText(prompt).then(
    () => store.notify(`Prompt copied. Paste it into ${assistant.label}.`),
    () => store.notify(`Hatch couldn't copy the prompt for ${assistant.label}.`, 'error'),
  )
}

/** Copy the prompt for any assistant Hatch doesn't list */
export function copyForAi(store: Store, selection = selectedText(store)): void {
  const path = store.activeFile()
  const vault = store.state.vault
  if (!path?.endsWith('.md') || !vault) return store.notify('Open a note to copy it.')
  void noteText(store, path).then((text) => {
    const p = sendPrompt({ kind: 'chat', maxPrompt: Infinity, label: 'AI' }, { path, title: vault.get(path)?.name ?? path, text, selection })
    return navigator.clipboard?.writeText(p.full).then(
      () => store.notify('Prompt copied. Paste it into any AI.'),
      () => store.notify("Hatch couldn't copy the prompt.", 'error'),
    )
  })
}

/**
 * Open an assistant's link. The desktop app hands app links to the system
 * through its own checked channel. A browser opens web links in a new tab,
 * and app links the way a clicked link would, so the browser asks first.
 */
function openLink(store: Store, url: string) {
  if (/^https?:/.test(url)) {
    if (store.platform.openExternal) store.platform.openExternal(url)
    else if (!window.open(url, '_blank', 'noopener,noreferrer')) store.notify('The browser blocked the new tab. Allow pop-ups for Hatch, or use Copy for any AI.', 'error')
    return
  }
  if (store.platform.openApp) return store.platform.openApp(url)
  const a = document.createElement('a')
  a.href = url
  a.rel = 'noopener noreferrer'
  a.click()
}

/**
 * Open the Send to AI menu: at `at` (the selection toolbar's button), next
 * to the selected text when there is some, or under the note's actions.
 */
export function openSendTo(store: Store, at?: { x: number; y: number }) {
  const path = store.activeFile()
  if (!path?.endsWith('.md')) return store.notify('Open a note to send it.')
  const selection = selectedText(store)
  let place = at ?? null
  const ed = store.editor
  if (!place && selection && ed && !ed.view.isDestroyed) {
    const c = ed.view.coordsAtPos(ed.view.state.selection.to)
    place = { x: c.left, y: c.bottom }
  }
  store.set({ sendTo: { at: place, selection } })
}
