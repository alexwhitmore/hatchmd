/**
 * Links that open an AI assistant with a prompt waiting in its message box,
 * for the prompt component on published sites. Each one waits for the reader
 * to press send. They match the links in @hatch/ai's sendTo.ts (a test there
 * checks that), which can't be imported here: @hatch/ai depends on this package.
 */

export interface PromptApp {
  id: string
  label: string
  /** Opens an app installed on the computer. Hidden on phones, which don't have it */
  app: boolean
  /** The longest the whole link may be */
  maxLink: number
  link(prompt: string): string
}

const enc = encodeURIComponent

/** Every assistant the prompt component can open, in the order its links show */
export const PROMPT_APPS: readonly PromptApp[] = [
  // code.claude.com/docs/en/deep-links: never sent until Enter
  { id: 'claude-code', label: 'Claude Code', app: true, maxLink: 15000, link: (p) => `claude-cli://open?q=${enc(p)}` },
  { id: 'codex', label: 'Codex', app: true, maxLink: 15000, link: (p) => `codex://new?prompt=${enc(p)}` },
  // The person confirms the prompt in Cursor first
  { id: 'cursor', label: 'Cursor', app: true, maxLink: 7500, link: (p) => `cursor://anysphere.cursor-deeplink/prompt?text=${enc(p)}` },
  { id: 'claude', label: 'Claude', app: false, maxLink: 7000, link: (p) => `https://claude.ai/new?q=${enc(p)}` },
  { id: 'chatgpt', label: 'ChatGPT', app: false, maxLink: 7000, link: (p) => `https://chatgpt.com/?prompt=${enc(p)}` },
]

/** The apps a prompt component opens when it doesn't say */
export const DEFAULT_PROMPT_APPS = ['claude-code', 'codex', 'cursor']

/** Find one by id, ignoring case */
export const promptApp = (id: string): PromptApp | undefined => PROMPT_APPS.find((a) => a.id === id.trim().toLowerCase())
