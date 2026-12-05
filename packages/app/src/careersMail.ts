import type { NoteMeta, Vault } from '@hatch/vault'
import { asText } from './careers.ts'
import type { Store } from './store.ts'

/**
 * Emailing candidates. The message opens in the sender's own email app,
 * from their own address: Hatch never mails an address nobody confirmed.
 * Templates are notes the team edits in Hiring/Email templates (subject in
 * the `subject` property, the body is the message). A line goes in the
 * candidate's note under Emails.
 */

const HIRING = 'Hiring'
export const TEMPLATES = `${HIRING}/Email templates`

const DEFAULTS: { name: string; subject: string; body: string }[] = [
  {
    name: 'Application received',
    subject: 'We got your application for {{role}}',
    body: 'Hi {{name}},\n\nThanks for applying for {{role}} at {{company}}. We read every application and will get back to you soon.\n\n{{sender}}',
  },
  {
    name: 'Invite to interview',
    subject: 'Next step for {{role}} at {{company}}',
    body: 'Hi {{name}},\n\nWe enjoyed reading your application for {{role}} and would like to talk. Reply with a few times that work for you this week.\n\n{{sender}}',
  },
  {
    name: 'Not moving forward',
    subject: 'Your application for {{role}}',
    body: 'Hi {{name}},\n\nThank you for your interest in {{role}} at {{company}}. We have decided not to move forward with your application this time.\n\nWe wish you the best with your search.\n\n{{sender}}',
  },
  {
    name: 'Offer',
    subject: 'An offer for {{role}} at {{company}}',
    body: 'Hi {{name}},\n\nWe would love for you to join {{company}} as {{role}}. Reply and we will send the details.\n\n{{sender}}',
  },
]

export interface EmailTemplate {
  name: string
  subject: string
  body: string
}

const FRONT = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

const notesIn = (vault: Vault) => vault.allNotes().filter((n) => n.path.startsWith(`${TEMPLATES}/`))

/** The team's templates, or the starter ones (kept in memory, nothing is written) when there are none */
export async function emailTemplates(vault: Vault): Promise<EmailTemplate[]> {
  const notes = notesIn(vault)
  if (!notes.length) return DEFAULTS.map((t) => ({ ...t }))
  const out: EmailTemplate[] = []
  for (const n of notes.toSorted((a, b) => a.title.localeCompare(b.title))) {
    const text = await vault.read(n.path).catch(() => '')
    out.push({ name: n.title, subject: typeof n.frontmatter.subject === 'string' ? n.frontmatter.subject : '', body: text.replace(FRONT, '').trim() })
  }
  return out
}

/** Write the starter templates as notes to edit, when the team asks to. Never over a note that's there. Returns the first. */
export async function writeStarterTemplates(vault: Vault): Promise<string> {
  for (const t of DEFAULTS) {
    const path = `${TEMPLATES}/${t.name}.md`
    if (vault.get(path)) continue
    await vault.write(path, `---\nsubject: ${JSON.stringify(t.subject)}\npublish: false\n---\n${t.body}\n`)
  }
  return notesIn(vault).toSorted((a, b) => a.title.localeCompare(b.title))[0]?.path ?? `${TEMPLATES}/${DEFAULTS[0]!.name}.md`
}

/** Put the candidate's details into a template */
export function fillTemplate(s: string, vars: Record<string, string>): string {
  return s.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vars[k.toLowerCase()] ?? m)
}

const unlink = (s: string) =>
  s
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')
    .pop()!

/** What a template can say about this candidate */
export function candidateVars(n: NoteMeta, company: string, sender: string): Record<string, string> {
  const role = typeof n.frontmatter.role === 'string' ? unlink(n.frontmatter.role) : ''
  return { name: n.title.split(/\s+/)[0] ?? n.title, fullname: n.title, role, company, sender }
}

/** A mailto: link with the subject and message filled in. Line breaks as CRLF, the way mail apps expect. */
export function mailtoLink(to: string, subject: string, text: string): string {
  const enc = (v: string) => encodeURIComponent(v.replace(/\r?\n/g, '\r\n'))
  return `mailto:${encodeURIComponent(to.trim())}?subject=${enc(subject)}&body=${enc(text)}`
}

/** Add a line under the note's Emails section, making it at the end the first time */
export function withEmailLine(text: string, entry: string): string {
  const line = `- ${entry}`
  const lines = text.split('\n')
  const head = lines.findIndex((l) => /^##\s+Emails\s*$/.test(l))
  if (head < 0) return `${text.replace(/\n*$/, '')}\n\n## Emails\n\n${line}\n`
  let end = lines.findIndex((l, i) => i > head && /^#{1,2}\s/.test(l))
  if (end < 0) end = lines.length
  // After the section's last non-empty line
  let at = end
  while (at > head + 1 && !lines[at - 1]!.trim()) at--
  lines.splice(at, 0, ...(at === head + 1 ? ['', line] : [line]))
  return lines.join('\n')
}

/** Note in the candidate's note that an email to them was written. Never throws: the email is already on its way. */
export async function recordCandidateEmail(store: Store, n: NoteMeta, subject: string): Promise<boolean> {
  const v = store.state.vault
  if (!v) return false
  try {
    const user = store.state.account.user
    const date = new Date().toISOString().slice(0, 10)
    await store.flushActive()
    const now = await v.read(n.path)
    const by = user?.name || user?.email
    const next = withEmailLine(now, `${date}: ${asText(subject, true)}${by ? ` (by ${asText(by, true)})` : ''}`)
    await store.restoreFile(n.path, new TextEncoder().encode(next))
    return true
  } catch {
    return false
  }
}
