import type { LinkCandidate } from '@hatch/editor'
import type { Vault } from '@hatch/vault'

/**
 * What the editor's [[ suggestions offer: every note, named the way a link
 * would name it. A name used once is enough (`[[Cabin]]`); a name two notes
 * share takes its path (`[[Projects/Cabin]]`), so the link always lands on
 * the note that was picked.
 */

/** A candidate with the note it stands for */
type Candidate = LinkCandidate & { path: string }

const cache = new WeakMap<Vault, { version: number; list: Candidate[] }>()

const aliasesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string') : typeof v === 'string' && v.trim() ? [v] : [])

/** The notes a link can point to, built once for each version of the vault's index */
export function linkCandidates(vault: Vault, version: number, except?: string | null): LinkCandidate[] {
  let hit = cache.get(vault)
  if (!hit || hit.version !== version) {
    const notes = vault.allNotes()
    const names = new Map<string, number>()
    for (const n of notes) names.set(n.name.toLowerCase(), (names.get(n.name.toLowerCase()) ?? 0) + 1)
    hit = {
      version,
      list: notes.map((n) => ({
        target: names.get(n.name.toLowerCase())! > 1 ? n.path.replace(/\.md$/i, '') : n.name,
        title: n.title,
        folder: n.folder,
        aliases: aliasesOf(n.frontmatter.aliases),
        mtime: n.mtime,
        path: n.path,
      })),
    }
    cache.set(vault, hit)
  }
  // Linking a note to itself is rare: it's left out
  return except ? hit.list.filter((c) => c.path !== except) : hit.list
}

/** A note's headings, for [[Note#heading]] */
export function linkHeadings(vault: Vault, target: string, from?: string | null): { level: number; text: string }[] | null {
  const path = vault.resolveLink(target, from ?? undefined)
  return path ? (vault.get(path)?.headings ?? null) : null
}

/** Make the note a new link names, unless it's there already. `Folder/Name` goes in that folder */
export async function createLinkedNote(vault: Vault, target: string, from?: string | null): Promise<void> {
  if (vault.resolveLink(target, from ?? undefined)) return
  const parts = target.split('/')
  const name = parts.pop()!.trim()
  await vault.create(parts.join('/'), name, `# ${name}\n`)
}
