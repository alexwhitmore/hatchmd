import { type ContextPart, LONG, type SessionsBridge, type SessionsStatus, TOOL_NAMES, type UsageReport, type UsageRow, WAIT_CAP } from '@hatch/sessions'
import { useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { sinceWords, tilde, toolName } from '../sessionsText.ts'
import { useStore } from '../store.ts'
import { sessionsPath } from '../views.ts'
import { HarnessCheck } from './SessionsDoctor.tsx'
import { OutboundCheck } from './SessionsOutbound.tsx'
import { PastSessions, Recall } from './SessionsRecall.tsx'
import { Results } from './SessionsResults.tsx'
import { QuietRules } from './SessionsSkills.tsx'
import { ReviewerScores } from './SessionsReviews.tsx'
import { Button, SwitchRow } from './ui.tsx'

/**
 * Usage: how the agents were used in the week before the last look. Sessions
 * and prompts, the tokens each tool wrote down, how long agents sat waiting
 * on the person, how many sessions ended in a commit, and files another
 * session had to change again soon after. All from the sessions on this
 * computer, nothing sent.
 */

const num = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })

/** "3h 20m", "45m", "under a minute" */
function duration(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 1) return ms > 0 ? 'under a minute' : 'none'
  const h = Math.floor(m / 60)
  return h ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`
}

const sum = (rows: UsageRow[], k: 'sessions' | 'prompts' | 'waitingMs' | 'committed' | 'claims' | 'unproven' | 'disputed') => rows.reduce((n, r) => n + r[k], 0)

/** "4 more than the week before", or nothing when there's nothing to compare */
function change(now: number, before: number, unit: (n: number) => string, fewer = 'fewer'): string | null {
  if (!before && !now) return null
  const d = now - before
  if (!d) return 'Same as the week before'
  return `${unit(Math.abs(d))} ${d > 0 ? 'more' : fewer} than the week before`
}

export function Usage({ bridge, status }: { bridge: SessionsBridge; status?: SessionsStatus }) {
  const store = useStore()
  const look = useLive(bridge, 'corrections', (b) => b.corrections())
  const [fresh, setFresh] = useState<UsageReport | null>(null)
  const [looking, setLooking] = useState(false)
  const report = fresh && (!look?.usage || fresh.to > look.usage.to) ? fresh : look?.usage
  const lookNow = async () => {
    setLooking(true)
    try {
      const l = await bridge.corrections(true)
      if (l.usage) setFresh(l.usage)
    } catch {
      store.notify('Hatch couldn’t look at your sessions.', 'warning')
    } finally {
      setLooking(false)
    }
  }
  if (!look) return null
  const home = status?.home ?? ''
  return (
    <div className="h-sessions-all h-sessions-usage">
      <div className="h-sessions-look">
        <p>{report ? `The 7 days before Hatch last looked, ${sinceWords(report.to)}. Counted from the sessions on this computer. Nothing is sent.` : 'Hatch hasn’t looked at your sessions yet.'}</p>
        <div className="h-row-actions">
          <Button loading={looking} onClick={() => void lookNow()}>
            Look now
          </Button>
        </div>
      </div>
      {report && (report.rows.length ? <Report report={report} home={home} /> : <p className="h-sessions-empty">No sessions in those 7 days.</p>)}
      <Results list={look.results} />
      <ReviewerScores list={look.scores} />
      <QuietRules list={look.quiet} home={home} />
      <Recall bridge={bridge} />
      <PastSessions bridge={bridge} />
      <Gate bridge={bridge} />
      <ReadGuardSwitch bridge={bridge} />
      <OutboundCheck bridge={bridge} />
      <HarnessCheck bridge={bridge} />
    </div>
  )
}

/** Whole reads of big files cost the most context: an optional guard stops them, with the fix in its message */
const READ_MAX = 40_000

function ReadGuardSwitch({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const guards = useLive(bridge, 'guards', (b) => b.guards?.() ?? Promise.resolve(null))
  if (!guards || !bridge.setReadGuard) return null
  const set = async (on: boolean) => {
    try {
      await bridge.setReadGuard?.(on ? READ_MAX : null)
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'That could not be changed.', 'warning')
    }
  }
  return (
    <section aria-labelledby="h-usage-reads">
      <h2 id="h-usage-reads" className="h-settings-section">
        Reading big files
      </h2>
      <SwitchRow
        className="h-usage-read-guard"
        checked={guards.readMax !== undefined}
        onChange={(v) => void set(v)}
        label="Stop Claude Code reading big files whole"
        description={`When Claude Code is about to read all of a file over ${num.format(READ_MAX / 1000)} KB, Hatch stops it and tells it to search first, then read the lines it needs. Pictures and PDFs are left alone. Off until you turn it on.`}
      />
      {guards.readStopped ? (
        <p className="h-sessions-note">{`Stopped ${guards.readStopped} whole ${guards.readStopped === 1 ? 'read' : 'reads'} this week.${guards.readOverridden ? ` After ${guards.readOverridden} of those, you told it to go ahead anyway, so the limit may be too low.` : ''}`}</p>
      ) : null}
    </section>
  )
}

/** The Stop gate: send Claude Code back once when it says it works with nothing run after its last change */
function Gate({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const gate = useLive(bridge, 'gate', (b) => b.gate?.() ?? Promise.resolve(null))
  if (!gate || !bridge.setGate || gate.state === 'none') return null
  const set = async (on: boolean) => {
    try {
      await bridge.setGate?.(on)
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'That could not be changed.', 'warning')
    }
  }
  const judged = gate.ran + gate.answered
  return (
    <section aria-labelledby="h-usage-gate">
      <h2 id="h-usage-gate" className="h-settings-section">
        Checking before it says done
      </h2>
      {gate.state === 'unsupported' ? (
        <p className="h-sessions-note">This needs a Unix shell, so it isn’t available on Windows yet.</p>
      ) : (
        <SwitchRow
          className="h-usage-gate"
          checked={gate.state === 'on'}
          onChange={(v) => void set(v)}
          label="Send Claude Code back to check"
          description="When Claude Code says something works or tests pass and ran nothing after its last change, Hatch sends it back once to run the check. Off until you turn it on."
        />
      )}
      {gate.blocks > 0 && (
        <p className="h-sessions-note" role="status">
          {`Sent back ${gate.blocks} ${gate.blocks === 1 ? 'time' : 'times'} this week.`}
          {judged > 0 && ` It then ran a check ${gate.ran} of ${judged} times. The other ${gate.answered} may have been false alarms.`}
        </p>
      )}
    </section>
  )
}

/** What each source of context is, and the fix when it's too much */
const PARTS: Record<ContextPart['kind'], { label: string; fix: string }> = {
  reads: { label: 'File reads', fix: 'Big files read whole. Ask agents to search first, then read the lines they need.' },
  commands: { label: 'Command output', fix: 'Long logs and test runs. Ask agents to pipe output through tail or grep, or to run only the failing tests.' },
  searches: { label: 'Searches', fix: 'Broad searches. Narrower patterns or a folder to search in keep these small.' },
  web: { label: 'Web pages', fix: 'Whole pages fetched. Ask for the part needed, or a summary.' },
  mcp: { label: 'MCP tools', fix: 'Tool results from MCP servers. Turn off servers a project doesn’t use, or ask for smaller results.' },
  images: { label: 'Screenshots and images', fix: 'Each picture costs about 1,500 tokens. Smaller screenshots, or text from the page when that’s enough.' },
  other: { label: 'Other tools', fix: 'Results from other tools.' },
}

/** A share as a whole percent */
const pct = (n: number, of: number) => `${of ? Math.round((n / of) * 100) : 0}%`

function Report({ report, home }: { report: UsageReport; home: string }) {
  const store = useStore()
  const { rows, before } = report
  const sessions = sum(rows, 'sessions')
  const wait = sum(rows, 'waitingMs')
  const costs = rows.filter((r) => r.costUsd !== undefined)
  const totals = [
    { label: 'Sessions', value: num.format(sessions), note: change(sessions, before.sessions, (n) => `${n}`) },
    { label: 'Prompts', value: num.format(sum(rows, 'prompts')), note: change(sum(rows, 'prompts'), before.prompts, (n) => `${n}`) },
    { label: 'Agents waited on you', value: duration(wait), note: change(Math.round(wait / 60_000), Math.round(before.waitingMs / 60_000), (n) => duration(n * 60_000), 'less') },
    { label: 'Ended with a commit or pull request', value: `${sum(rows, 'committed')} of ${sessions}`, note: null },
    {
      label: 'Said it worked with nothing run after the last change',
      value: `${sum(rows, 'unproven')} of ${sum(rows, 'claims')}`,
      note: sum(rows, 'claims') ? `Replies like “tests pass” with no command run after the agent’s last change. ${sum(rows, 'disputed')} you said were still broken.` : null,
    },
  ]
  return (
    <div className="h-usage">
      <dl className="h-stats-totals h-usage-totals">
        {totals.map((t) => (
          <div key={t.label}>
            <dt>{t.label}</dt>
            <dd>{t.value}</dd>
            {t.note && <dd className="h-usage-note">{t.note}</dd>}
          </div>
        ))}
      </dl>
      <section aria-labelledby="h-usage-tools">
        <h2 id="h-usage-tools" className="h-settings-section">
          By tool
        </h2>
        <div className="h-usage-scroll">
          <table className="h-stats-forms h-usage-table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Sessions</th>
                <th scope="col">Tokens in</th>
                <th scope="col">Tokens out</th>
                <th scope="col">Waited on you</th>
                <th scope="col">Unproven claims</th>
                <th scope="col">Context per call</th>
                <th scope="col">Most in one call</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.tool}${r.account ?? ''}`}>
                  <th scope="row">{toolName(r)}</th>
                  <td>{num.format(r.sessions)}</td>
                  <td>{r.input ? num.format(r.input) : '–'}</td>
                  <td>{r.output ? num.format(r.output) : '–'}</td>
                  <td>{duration(r.waitingMs)}</td>
                  <td>{r.claims ? `${r.unproven} of ${r.claims}` : '–'}</td>
                  <td>{r.calls ? num.format(r.input / r.calls) : '–'}</td>
                  <td>{r.peak ? num.format(r.peak) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.blind.map((b) => (
          <p
            key={b.tool}
            className="h-sessions-note h-usage-blind"
          >{`Hatch found no token counts in the last ${b.sessions} ${TOOL_NAMES[b.tool]} sessions${b.version ? ` (version ${b.version})` : ''}. ${TOOL_NAMES[b.tool]} may have changed how it writes them, so its token numbers are missing until Hatch catches up.`}</p>
        ))}
        <p className="h-help">
          Tokens are what each tool wrote down, subagents included. {costs.length ? `Reported cost: ${costs.map((r) => `${toolName(r)} ${usd.format(r.costUsd!)}`).join(', ')}. ` : ''}Hatch doesn’t
          guess a price, since most plans are a subscription. Waiting counts from the agent’s last reply to your next prompt, at most {WAIT_CAP / 60_000} minutes each time.
        </p>
      </section>
      {report.models.length > 1 && (
        <section aria-labelledby="h-usage-models">
          <h2 id="h-usage-models" className="h-settings-section">
            Claims by model
          </h2>
          <div className="h-usage-scroll">
            <table className="h-stats-forms h-usage-table">
              <thead>
                <tr>
                  <th scope="col">Model</th>
                  <th scope="col">Said it worked</th>
                  <th scope="col">With nothing run</th>
                  <th scope="col">You said still broken</th>
                </tr>
              </thead>
              <tbody>
                {report.models.map((m) => (
                  <tr key={m.model}>
                    <th scope="row">{m.model === 'unknown' ? 'Not recorded' : m.model}</th>
                    <td>{num.format(m.claims)}</td>
                    <td>{`${num.format(m.unproven)} (${pct(m.unproven, m.claims)})`}</td>
                    <td>{`${num.format(m.disputed)} (${pct(m.disputed, m.claims)})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="h-help">Each reply counts for the model that wrote it. A model that often says it works with nothing run is one to send back to check (below), or to give smaller tasks.</p>
        </section>
      )}
      {report.context.length > 0 && (
        <section aria-labelledby="h-usage-context">
          <h2 id="h-usage-context" className="h-settings-section">
            What fills the context
          </h2>
          <div className="h-usage-scroll">
            <table className="h-stats-forms h-usage-table h-usage-context">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">About</th>
                  <th scope="col">Large ones</th>
                  <th scope="col" className="h-usage-fix">
                    What helps
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.context.map((p) => (
                  <tr key={p.kind}>
                    <th scope="row">{PARTS[p.kind].label}</th>
                    <td>{num.format(p.tokens)} tokens</td>
                    <td>{p.big || '–'}</td>
                    <td className="h-usage-fix">{PARTS[p.kind].fix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="h-help">Estimated from what tools handed back to agents, at about 4 characters a token, counted once each. Large means over 20,000 characters.</p>
          {rows
            .filter((r) => r.instructions > 0 && r.calls > 0)
            .map((r) => (
              <p key={`${r.tool}${r.account ?? ''}`} className="h-help">
                {`Your personal instructions add about ${num.format(r.instructions)} tokens to every ${toolName(r)} call, ${Math.max(1, Math.round((r.instructions / (r.input / r.calls || 1)) * 100))}% of an average call. Cutting rules that never come up makes every call lighter.`}
              </p>
            ))}
        </section>
      )}
      {report.long.length > 0 && (
        <section aria-labelledby="h-usage-long">
          <h2 id="h-usage-long" className="h-settings-section">
            Sessions that ran long
          </h2>
          <p className="h-help">
            These carried over {num.format(LONG)} tokens of context in one call. Past that, each reply costs more and agents lose track of the start. A fresh session with a hand-off is cheaper and
            sharper.
          </p>
          <ul className="h-sessions-list h-usage-long">
            {report.long.map((l) => (
              <li key={l.id} className="h-followup">
                <div className="h-followup-text">
                  <span className="h-followup-rule">{l.title}</span>
                  <span className="h-followup-meta">
                    {toolName({ tool: l.tool })}, up to {num.format(l.peak)} tokens of context
                  </span>
                </div>
                <Button size="sm" onClick={() => store.open(sessionsPath({ id: l.id }))}>
                  Open to hand off
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.redone.length > 0 && (
        <section aria-labelledby="h-usage-redone">
          <h2 id="h-usage-redone" className="h-settings-section">
            Changed again within 2 days
          </h2>
          <p className="h-help">Files more than one session changed soon after each other. Often a sign the first try missed something, or of two agents working on one file.</p>
          <div className="h-usage-scroll">
            <table className="h-stats-forms h-usage-table">
              <thead>
                <tr>
                  <th scope="col">File</th>
                  <th scope="col">Sessions</th>
                  <th scope="col">Tools</th>
                </tr>
              </thead>
              <tbody>
                {report.redone.map((f) => (
                  <tr key={f.path}>
                    <th scope="row">{tilde(f.path, home)}</th>
                    <td>{f.sessions}</td>
                    <td>{f.tools.map((t) => toolName({ tool: t })).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
