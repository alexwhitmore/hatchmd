import type { SessionsBridge } from '@hatch/sessions'
import { useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { Button } from './ui.tsx'

/** The harness check: what's quietly broken in the agents' settings and instruction files */
export function HarnessCheck({ bridge }: { bridge: SessionsBridge }) {
  const [round, setRound] = useState(0)
  const report = useLive(bridge, `doctor:${round}`, (b) => b.doctor?.() ?? Promise.resolve(null))
  // Nothing to check when no agent is set up here
  if (!report?.files) return null
  const { files, findings } = report
  return (
    <section aria-labelledby="h-usage-doctor" className="h-usage-doctor">
      <h2 id="h-usage-doctor" className="h-settings-section">
        Harness check
      </h2>
      <div className="h-sessions-look">
        <p role="status">
          {findings.length
            ? `${findings.length} ${findings.length === 1 ? 'problem' : 'problems'} in your agents’ settings and instructions. Hatch only reads these files.`
            : `Nothing wrong in the ${files} ${files === 1 ? 'file' : 'files'} Hatch read: settings parse, every hook’s script is there, none run twice, and every CLAUDE.md import exists.`}
        </p>
        <div className="h-row-actions">
          <Button size="sm" onClick={() => setRound(round + 1)}>
            Check again
          </Button>
        </div>
      </div>
      {findings.length > 0 && (
        <ul className="h-sessions-list" aria-label="Problems found">
          {findings.map((f) => (
            <li key={f.id} className="h-followup">
              <div className="h-followup-text">
                <span className="h-followup-rule">{`${f.file}: ${f.problem}`}</span>
                <span className="h-followup-meta">{f.fix}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
