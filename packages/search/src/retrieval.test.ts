import { describe, expect, it } from 'vitest'
import { QUESTIONS, VAULT } from './retrieval.fixture.ts'
import { SearchIndex, snippet } from './index.ts'

/** Top-three hits and answering snippets over the fixture vault, as fractions of the questions */
function measure() {
  const ix = new SearchIndex()
  for (const d of VAULT) ix.set(d)
  let top1 = 0
  let top3 = 0
  let answered = 0
  const missed: string[] = []
  for (const q of QUESTIONS) {
    const hits = ix.search(q.q, { limit: 3 })
    const at = hits.findIndex((h) => h.id === q.note)
    if (at === 0) top1++
    if (at >= 0) top3++
    const hit = hits[at]
    const body = VAULT.find((d) => d.id === q.note)!.body
    if (hit && snippet(body, hit.words).toLowerCase().includes(q.answer.toLowerCase())) answered++
    else missed.push(q.q)
  }
  const n = QUESTIONS.length
  return { top1: top1 / n, top3: top3 / n, answered: answered / n, missed }
}

describe('retrieval over a small vault', () => {
  it('finds the answering note and shows the answering line', () => {
    const r = measure()
    console.info(`retrieval: top1 ${r.top1.toFixed(2)}, top3 ${r.top3.toFixed(2)}, answered in snippet ${r.answered.toFixed(2)}`, r.missed)
    // Floors, raised as search gets better: never lowered to make a change pass
    expect(r.top1).toBeGreaterThanOrEqual(0.85)
    expect(r.top3).toBeGreaterThanOrEqual(0.95)
    expect(r.answered).toBeGreaterThanOrEqual(0.9)
  })
})
