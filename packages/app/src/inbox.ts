import { httpForms, httpSites, itemKey, readSiteConfig, remoteVotes, type RemoteSubmission, selectNotes } from '@hatch/publish'
import { joinPath } from '@hatch/vault'
import { asText, fileName, pullApplications } from './careers.ts'
import type { Store } from './store.ts'

/**
 * A hosted site's inbox: form submissions and job applications wait on the
 * server until the app brings them into the vault as notes. Each note
 * records the id it came from, so a retry or a second device never makes
 * a duplicate, and the server copy is deleted only after the note is written.
 */

const quote = (s: string) => JSON.stringify(s)
/** Property names come from the form's field names: lowercase words and dashes */
const propName = (s: string) => (/^[a-z][a-z0-9-]{0,39}$/.test(s) && !['publish', 'submission', 'form', 'submitted', 'tags', 'aliases'].includes(s) ? s : null)

export function submissionNote(s: RemoteSubmission): { title: string; text: string } {
  const date = new Date(s.createdAt).toISOString().slice(0, 10)
  const fields = s.form.fields
  const get = (name: string) => (Object.hasOwn(s.values, name) && typeof s.values[name] === 'string' ? s.values[name] : '')
  const titleField = fields.find((f) => f.type === 'text' && get(f.name)) ?? null
  const title = titleField ? get(titleField.name) : `${s.form.title || 'Form'} ${date}`
  const fm = ['---', `form: ${quote(s.form.title || s.form.id)}`, `submission: ${quote(s.id)}`, `submitted: ${date}`, 'publish: false']
  const body: string[] = [`# ${asText(title, true)}`, '']
  for (const f of fields) {
    const v = get(f.name)
    if (!v || f === titleField) continue
    const key = propName(f.name)
    // Short answers become properties (so boards can group by them), long ones sections
    if (key && (f.type === 'choice' || f.type === 'email' || f.type === 'checkbox')) fm.push(`${key}: ${quote(v)}`)
    else body.push(`## ${asText(f.label, true)}`, '', asText(v), '')
  }
  fm.push('---')
  return { title, text: `${fm.join('\n')}\n${body.join('\n')}` }
}

let running: Promise<{ submissions: number; applications: number }> | null = null

/** Bring everything waiting into the vault. Safe to call often. */
export function pullInbox(store: Store): Promise<{ submissions: number; applications: number }> {
  return (running ??= run(store).finally(() => (running = null)))
}

async function run(store: Store) {
  const applications = await pullApplications(store)
  const v = store.state.vault
  const client = store.accountClient
  if (!v || !client?.request || !client.baseUrl || !store.state.account.user) return { submissions: 0, applications }
  const config = await readSiteConfig(v)
  if (!config?.hosted) return { submissions: 0, applications }
  const request = client.request.bind(client)
  const site = (await httpSites(request, client.baseUrl).list()).find((s) => s.slug === config.hosted)
  if (!site) return { submissions: 0, applications }
  const api = httpForms(request)
  const have = new Set(
    v
      .allNotes()
      .map((n) => n.frontmatter.submission)
      .filter((x): x is string => typeof x === 'string'),
  )
  let submissions = 0
  for (const s of await api.list(site.id)) {
    try {
      if (!have.has(s.id)) {
        const folder = s.form.folder
          .split('/')
          .map(fileName)
          .filter((x) => x && x !== 'Untitled')
          .join('/')
        const { title, text } = submissionNote(s)
        const path = v.freePath(joinPath(folder || 'Inbox', `${fileName(title)}.md`))
        await v.write(path, text)
        have.add(s.id)
        submissions++
      }
      await api.remove(site.id, s.id)
    } catch (e) {
      console.warn('A form response could not be brought in:', (e as Error).message)
    }
  }
  if (submissions) store.set({ tree: v.tree(), indexVersion: store.state.indexVersion + 1 })
  // Roadmaps: copy vote counts into each item's `votes` property, only when they changed
  if (config.kind === 'roadmap') {
    try {
      const counts = await remoteVotes(request, site.id)
      for (const n of selectNotes(v.allNotes(), config)) {
        if (typeof n.frontmatter.status !== 'string') continue
        const key = await itemKey(n.path, n.frontmatter.id)
        // Only counts the server knows about: an item nobody voted on keeps what the note says
        if (!Object.hasOwn(counts, key)) continue
        if (Number(n.frontmatter.votes ?? 0) !== counts[key]) await store.setNoteProperty(n.path, 'votes', counts[key])
      }
    } catch (e) {
      console.warn('Vote counts could not be updated:', (e as Error).message)
    }
  }
  return { submissions, applications }
}
