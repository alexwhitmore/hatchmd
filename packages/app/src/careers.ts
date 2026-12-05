import { httpCareers, httpSites, readSiteConfig, type RemoteApplication } from '@hatch/publish'
import { joinPath } from '@hatch/vault'
import { CANDIDATES } from './candidate.ts'
import type { Store } from './store.ts'

/**
 * Brings job applications from the server into the vault. Each one becomes
 * a candidate note (with the resume saved next to it) in
 * Candidates/<Role>/<Name>.md, with a `stage` property the Board view
 * groups by. Once a note is written, the copy on the server is deleted.
 */

export const STAGES = ['Applied', 'Screen', 'Interview', 'Offer', 'Hired', 'Rejected']
export { CANDIDATES }

/** A safe file name on every OS: no separators, no leading dots, no Windows device names */
export function fileName(s: string): string {
  let n = s
    .replace(/[\\/:*?"<>|#^[\]\x00-\x1f\x7f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = `${n} (candidate)`
  return n || 'Untitled'
}

/**
 * Text people typed into a public form goes in as plain text: nothing that
 * Hatch would read as a heading, task, list, link, embed, tag or HTML.
 * Characters are escaped, and a # gets an invisible joiner so it never makes a tag.
 */
export function asText(s: string, oneLine = false): string {
  const lines = (oneLine ? s.replace(/[\r\n]+/g, ' ') : s.replace(/\r\n?/g, '\n')).split('\n')
  return lines
    .map((l) =>
      l
        .replace(/[\\`*_[\]<>|~!$]/g, (c) => `\\${c}`)
        .replace(/%%/g, '%\\%')
        .replace(/&/g, '&amp;')
        .replace(/^(\s*)([-=]{2,}\s*)$/, '$1\\$2')
        .replace(/#/g, '#\u200b')
        .replace(/^(\s*)([-+=]|\d+[.)])(?=\s|$)/, '$1\\$2'),
    )
    .join('\n')
}
const quote = (s: string) => JSON.stringify(s)

/** What a new candidate note's Scorecard says, unless the team wrote their own in Hiring/Scorecard.md */
export const DEFAULT_SCORECARD = '- Skills:\n- Experience:\n- Communication:\n- Overall:'

export function candidateNote(a: RemoteApplication, resumeLink: string | null, jobLink: string | null, scorecard?: string): string {
  const date = new Date(a.createdAt).toISOString().slice(0, 10)
  const fm = [
    '---',
    `stage: ${STAGES[0]}`,
    // Candidate notes are private, even inside a folder that gets published
    'publish: false',
    `application: ${quote(a.id)}`,
    `role: ${quote(jobLink ? `[[${jobLink}]]` : a.jobTitle)}`,
    `email: ${quote(a.email)}`,
    ...(a.phone ? [`phone: ${quote(a.phone)}`] : []),
    `applied: ${date}`,
    'source: Careers site',
    '---',
  ]
  const links = a.links
    .split(/[\s,]+/)
    .filter((l) => /^https?:\/\/\S+$/i.test(l))
    .map((l) => `- <${l.replace(/[<>]/g, '')}>`)
  const body = [
    `# ${asText(a.name, true)}`,
    '',
    `Applied for ${asText(a.jobTitle, true)} on ${date}.`,
    ...(resumeLink ? ['', `Resume: [[${resumeLink}|Resume]]`] : []),
    ...(links.length ? ['', '## Links', '', ...links] : []),
    ...a.answers.flatMap((x) => ['', `## ${asText(x.question, true)}`, '', x.answer ? asText(x.answer) : '_No answer_']),
    ...(scorecard?.trim() ? ['', '## Scorecard', '', scorecard.trim()] : []),
    '',
    '## Notes',
    '',
  ]
  return `${fm.join('\n')}\n${body.join('\n')}`
}

let running: Promise<number> | null = null
/** Sites linked to their vault this session, so it's asked once */
const linked = new Map<string, string>()

/** Pull every waiting application in. Returns how many came in. Safe to call often. */
export function pullApplications(store: Store): Promise<number> {
  return (running ??= run(store).finally(() => (running = null)))
}

/**
 * The careers site this vault takes applications for: your own, or the one a
 * vault shared with you is linked to. Null when there is none to reach.
 */
async function careersSite(store: Store) {
  const v = store.state.vault
  const client = store.accountClient
  if (!v || !client?.request || !client.baseUrl || !store.state.account.user) return null
  const config = await readSiteConfig(v)
  if (!config || config.kind !== 'careers' || !config.hosted) return null
  const request = client.request.bind(client)
  const api = httpCareers(request)
  const own = (await httpSites(request, client.baseUrl).list()).find((s) => s.slug === config.hosted)
  const remote = store.state.cloud.remote
  // Your own site: the people this synced vault is shared with become its hiring team.
  // A vault shared with you: bring in the applications of the site it's linked to.
  if (own && remote && !remote.owner && linked.get(own.id) !== remote.id) {
    // Never in the way of bringing your own applications in (the vault may be gone from the server)
    try {
      await api.linkVault(own.id, remote.id)
      linked.set(own.id, remote.id)
    } catch (e) {
      console.warn('Could not make this vault the careers site’s hiring team:', (e as Error).message)
    }
  }
  const team = !own && remote?.owner ? (await api.teamSite(remote.id)).site : null
  const site = own ?? (team?.slug === config.hosted ? team : null)
  return site ? { api, site } : null
}

/**
 * Delete candidates for good: their notes, resumes, history and comments.
 * The server has nothing of theirs once an application is brought in. Ask
 * first. Returns how many notes went.
 */
export async function deleteCandidates(store: Store, paths: readonly string[]): Promise<number> {
  return (await store.purgeNotes(paths)).notes.length
}

async function run(store: Store): Promise<number> {
  const v = store.state.vault
  const target = v && (await careersSite(store))
  if (!v || !target) return 0
  const { api, site } = target
  // Applications already in the vault (from an earlier pull that couldn't delete, or another device)
  const have = new Set(
    v
      .allNotes()
      .filter((n) => n.path.startsWith(`${CANDIDATES}/`))
      .map((n) => n.frontmatter.application)
      .filter((x): x is string => typeof x === 'string'),
  )
  // The team's scorecard, the same for every new candidate
  const custom = v.get('Hiring/Scorecard.md') ? await v.read('Hiring/Scorecard.md').catch(() => null) : null
  const scorecard = custom === null ? DEFAULT_SCORECARD : custom.replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, '')
  let count = 0
  const failed: string[] = []
  for (const a of await api.list(site.id)) {
    try {
      if (!have.has(a.id)) {
        const folder = joinPath(CANDIDATES, fileName(a.jobTitle))
        const path = v.freePath(joinPath(folder, `${fileName(a.name)}.md`))
        let resumeLink: string | null = null
        if (a.resume) {
          const data = await api.resume(site.id, a.id)
          const saved = await v.saveAttachment(path, fileName(a.resume.name.replace(/\.(pdf|docx?)$/i, '')) + (/\.(pdf|docx?)$/i.exec(a.resume.name)?.[0] ?? '.pdf'), data)
          resumeLink = saved.path
        }
        const job = v.resolveLink(a.jobTitle)
        await v.write(path, candidateNote(a, resumeLink, job ? a.jobTitle : null, scorecard))
        have.add(a.id)
        count++
      }
      // Only once the note is safely written does the server copy go
      await api.remove(site.id, a.id)
    } catch (e) {
      // One bad application doesn't hold up the rest; it stays on the server for next time
      failed.push(`${a.name}: ${(e as Error).message}`)
    }
  }
  if (failed.length) console.warn('Some applications could not be brought in:', failed)
  if (count) store.set({ tree: v.tree(), indexVersion: store.state.indexVersion + 1 })
  return count
}
