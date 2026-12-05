import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readReview, type ReviewFinding } from '../reviews.ts'

/** Saved peer reviews in each repo's git common directory. Small JSON files, read whole */
export async function readPeerReviews(repos: Iterable<string>, since: number): Promise<ReviewFinding[]> {
  const out: ReviewFinding[] = []
  for (const repo of new Set(repos)) {
    const top = join(repo, 'peer-reviews')
    let reviewers: string[]
    try {
      reviewers = await readdir(top)
    } catch {
      continue
    }
    for (const r of reviewers.slice(0, 20)) {
      let names: string[]
      try {
        names = (await readdir(join(top, r)))
          .filter((n) => n.endsWith('.json'))
          .toSorted()
          .slice(-400)
      } catch {
        continue
      }
      for (const n of names) {
        const file = join(top, r, n)
        try {
          const s = await stat(file)
          if (!s.isFile() || s.size > 1_000_000 || s.mtimeMs < since) continue
          out.push(...readReview(await readFile(file, 'utf8'), `${r}/${n}`, repo, s.mtimeMs))
        } catch {}
      }
    }
  }
  return out
}
