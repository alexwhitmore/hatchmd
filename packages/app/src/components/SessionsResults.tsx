import { addRule, RESULT_RULE, type SessionResult, RULES_NOTE } from '@hatch/sessions'
import { useState } from 'react'
import { toolName } from '../sessionsText.ts'
import { useStore } from '../store.ts'
import { sessionsPath } from '../views.ts'
import { Button } from './ui.tsx'

const WORDS: Record<SessionResult['status'], string> = { done: 'Done', partial: 'Partly done', blocked: 'Blocked' }

/** How sessions ended, in the agents' own Result lines, and what they left open */
export function Results({ list }: { list: SessionResult[] | undefined }) {
  const store = useStore()
  const [asked, setAsked] = useState(false)
  if (!list) return null
  const ask = async () => {
    const before = await store.currentText(RULES_NOTE)
    if (before?.includes(RESULT_RULE)) return setAsked(true)
    const r = await store.applyProposal({ path: RULES_NOTE, before, after: addRule(before, RESULT_RULE) }, 'Agent rule added')
    if (r === 'changed') return store.notify('Agent rules changed while this was saving. Try again.', 'warning')
    setAsked(true)
    store.notify('Added to Agent rules. Update agents to copy it in.')
  }
  const count = (s: SessionResult['status']) => list.filter((r) => r.status === s).length
  const open = list.filter((r) => r.open.length > 0)
  return (
    <section aria-labelledby="h-usage-results" className="h-usage-results">
      <h2 id="h-usage-results" className="h-settings-section">
        How sessions ended
      </h2>
      {list.length === 0 ? (
        <div className="h-sessions-look">
          <p>No session said how it ended. Agents can end each task with a Result line: done, partly done or blocked, why, and what’s left open. Hatch then lists what’s left here.</p>
          <div className="h-row-actions">
            <Button size="sm" disabled={asked} onClick={() => void ask()}>
              {asked ? 'In Agent rules' : 'Ask agents for it'}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="h-help">{`${count('done')} done, ${count('partial')} partly done, ${count('blocked')} blocked, in the agents’ own words.`}</p>
          {open.length > 0 && (
            <ul className="h-sessions-list" aria-label="Left open">
              {open.slice(0, 12).map((r) => (
                <li key={r.id} className="h-followup">
                  <div className="h-followup-text">
                    <span className="h-followup-rule">{r.open.join('. ')}</span>
                    <span className="h-followup-meta">{`${WORDS[r.status]} in ${r.title}, ${toolName({ tool: r.tool })}.${r.why ? ` ${r.why}` : ''}`}</span>
                  </div>
                  <Button size="sm" onClick={() => store.open(sessionsPath({ id: r.id }))}>
                    Open
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
