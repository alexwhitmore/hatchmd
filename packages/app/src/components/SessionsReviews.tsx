import { addRule, type KnownError, type ReviewerScore, type ReviewPattern, readRules, RULES_NOTE, sameRule } from '@hatch/sessions'
import { useEffect, useId, useState } from 'react'
import { relativeTime } from '../history.ts'
import { lastPart, tilde } from '../sessionsText.ts'
import { useAppState, useStore } from '../store.ts'
import { Button, Disclosure } from './ui.tsx'

/**
 * Rules Hatch offers for one repo: kinds of finding peer reviews keep making,
 * and errors agents keep hitting with what got past them. The person edits
 * the wording and adds it to "Agent rules", under that repo's folder.
 */

const DISMISSED = 'sessions:reviews:dismissed'
/** A repo's top folder, from git's common directory */
const repoFolder = (repo: string) => repo.replace(/[\\/]\.git[\\/]?$/, '')

/** A rule Hatch offers for one repo, with what it saw */
interface Offer {
  id: string
  rule: string
  /** The repo's top folder */
  folder: string
  said: string
  evidence: { key: string; text: string; from: string }[]
  /** "What the reviews found, 3 times" */
  more: string
}

/** Offered rules the person edits and adds to "Agent rules" under the repo's folder, or dismisses */
function Offers({ title, help, list, home }: { title: string; help: string; list: Offer[]; home: string }) {
  const store = useStore()
  const headId = useId()
  const note = useAppState((s) => s.vault?.get(RULES_NOTE))
  const [dismissed, setDismissed] = useState<string[]>(() => store.platform.settings.get(DISMISSED, []))
  const [noteText, setNoteText] = useState<string | null>(null)
  // Rules already in the note aren't offered again
  const inNote = (rule: string) => !!noteText && readRules(noteText).some((s) => s.rules.some((r) => sameRule(r, rule)))
  // The note's text, read again when it changes on disk
  useEffect(() => {
    let live = true
    void store.currentText(RULES_NOTE).then((t) => live && setNoteText(t ?? ''))
    return () => {
      live = false
    }
  }, [store, note])
  const open = list.filter((p) => !dismissed.includes(p.id) && !inNote(p.rule))
  if (!open.length) return null
  const dismiss = (id: string) => {
    // Read again: another list may have dismissed one meanwhile
    const next = [...store.platform.settings.get<string[]>(DISMISSED, []), id].slice(-500)
    store.platform.settings.set(DISMISSED, next)
    setDismissed(next)
  }
  const accept = async (p: Offer, rule: string) => {
    const before = await store.currentText(RULES_NOTE)
    const after = addRule(before, rule, p.folder)
    const r = await store.applyProposal({ path: RULES_NOTE, before, after }, 'Agent rule added')
    if (r === 'changed') return store.notify('Agent rules changed while this was saving. Try again.', 'warning')
    setNoteText(after)
    store.notify('Added to Agent rules')
  }
  return (
    <section className="h-sessions-reviews" aria-labelledby={headId}>
      <h2 id={headId} className="h-settings-section">
        {title}
      </h2>
      <p className="h-help">{help}</p>
      <ul className="h-sessions-list h-corrections" aria-label={title}>
        {open.map((p) => (
          <li key={p.id}>
            <OfferCard p={p} home={home} onAccept={(rule) => void accept(p, rule)} onDismiss={() => dismiss(p.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function OfferCard({ p, home, onAccept, onDismiss }: { p: Offer; home: string; onAccept(rule: string): void; onDismiss(): void }) {
  const id = useId()
  const [rule, setRule] = useState(p.rule)
  const [open, setOpen] = useState(false)
  return (
    <section className="h-correction" aria-labelledby={`${id}-said`}>
      <p className="h-correction-said" id={`${id}-said`}>
        {p.said}
      </p>
      <label className="h-visually-hidden" htmlFor={`${id}-rule`}>
        Rule
      </label>
      <textarea id={`${id}-rule`} className="h-input h-correction-rule" rows={2} value={rule} onChange={(e) => setRule(e.target.value)} />
      <Disclosure summary={p.more} open={open} onToggle={() => setOpen(!open)}>
        {p.evidence.map((f) => (
          <div key={f.key} className="h-correction-quote h-review-finding">
            <span className="h-correction-text">{f.text}</span>
            <span className="h-correction-from">{f.from}</span>
          </div>
        ))}
      </Disclosure>
      <div className="h-correction-actions">
        <span className="h-correction-buttons">
          <Button onClick={onDismiss}>Dismiss</Button>
          <Button variant="primary" disabled={!rule.trim()} tooltip={`Only when working in ${tilde(p.folder, home)}`} onClick={() => onAccept(rule.trim())}>
            Add to rules
          </Button>
        </span>
      </div>
    </section>
  )
}

/** From peer reviews: kinds of finding reviews of one repo keep making, offered as a check */
export function ReviewChecks({ list, home }: { list: ReviewPattern[]; home: string }) {
  const offers = list.map((p): Offer => {
    const folder = repoFolder(p.repo)
    return {
      id: p.id,
      rule: p.rule,
      folder,
      said: `Found ${p.count} times in ${p.reviews} reviews of ${lastPart(folder)}, by ${p.reviewers.join(' and ')}`,
      more: `What the reviews found, ${p.findings.length} ${p.findings.length === 1 ? 'time' : 'times'}`,
      evidence: p.findings.map((f) => ({
        key: `${f.review}${f.finding}`,
        text: f.finding,
        from: `${f.severity}, ${f.file}, ${f.reviewer}${f.branch ? ` on ${f.branch}` : ''}, ${relativeTime(f.at)}`,
      })),
    }
  })
  return <Offers title="From peer reviews" help="Findings that reviews of a repo keep making. Added as a check, agents look for it before they finish." list={offers} home={home} />
}

/** Errors agents keep hitting in a repo, with what got past them */
export function KnownErrors({ list, home }: { list: KnownError[] | undefined; home: string }) {
  if (!list?.length) return null
  const offers = list.map((e): Offer => ({
    id: e.id,
    rule: e.rule,
    folder: e.repo,
    said: `${e.command} failed this way in ${e.sessions} sessions in ${lastPart(e.repo)}`,
    more: 'The error and what fixed it',
    evidence: [
      { key: 'error', text: e.error, from: `the error, last ${relativeTime(e.last)}, from the command’s output` },
      { key: 'fix', text: e.fix, from: `got past it in ${e.fixed} of ${e.sessions} sessions` },
    ],
  }))
  return (
    <Offers
      title="Errors agents keep hitting"
      help="The same command failing the same way in different sessions, and what got it working. Added as a rule, agents do that first."
      list={offers}
      home={home}
    />
  )
}

/** "6m", "40s" */
const took = (secs: number) => (secs >= 60 ? `${Math.round(secs / 60)}m` : `${secs}s`)

/** Each peer reviewer: how many of its findings agents then acted on, to pick the reviewer worth running */
export function ReviewerScores({ list }: { list: ReviewerScore[] | undefined }) {
  if (!list?.length) return null
  return (
    <section aria-labelledby="h-usage-reviewers" className="h-usage-reviewers">
      <h2 id="h-usage-reviewers" className="h-settings-section">
        Peer reviewers
      </h2>
      <p className="h-help">
        Reviews saved in your repos in the 30 days before. A finding was acted on when an agent on that branch changed the file it names within two days, and it didn’t come back in a later review.
        Good for comparing reviewers, not for grading one finding.
      </p>
      <ul className="h-sessions-list" aria-label="Peer reviewers">
        {list.map((r) => (
          <li key={r.reviewer} className="h-followup">
            <div className="h-followup-text">
              <span className="h-followup-rule">{r.followed ? `${r.reviewer}: acted on ${r.acted} of ${r.followed} findings` : `${r.reviewer}: no findings Hatch could follow yet`}</span>
              <span className="h-followup-meta">{`${r.reviews} ${r.reviews === 1 ? 'review' : 'reviews'}, ${r.findings} ${r.findings === 1 ? 'finding' : 'findings'}, ${r.high} high${r.seconds ? `, about ${took(r.seconds)} a review` : ''}.`}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
