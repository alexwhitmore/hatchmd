import type { SessionsBridge } from '@hatch/sessions'
import { useId, useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { useStore } from '../store.ts'
import { Button, SwitchRow } from './ui.tsx'

/** The outbound check: secrets, and words the person never wants sent, stopped in text agents send out */
export function OutboundCheck({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const id = useId()
  const guards = useLive(bridge, 'guards', (b) => b.guards?.() ?? Promise.resolve(null))
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  if (!guards || !bridge.setOutbound) return null
  const on = !!guards.outbound
  const saved = guards.outbound?.phrases.join('\n') ?? ''
  const text = draft ?? saved
  const set = async (value: Parameters<NonNullable<SessionsBridge['setOutbound']>>[0]) => {
    setSaving(true)
    try {
      // Cancelled in the dialog: the words typed stay, to save again
      if (await bridge.setOutbound?.(value)) setDraft(null)
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'That could not be changed.', 'warning')
    } finally {
      setSaving(false)
    }
  }
  const phrases = text
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean)
  const stopped = guards.outboundStopped ?? 0
  const passed = guards.outboundPassed ?? 0
  const overridden = guards.outboundOverridden ?? 0
  return (
    <section aria-labelledby="h-usage-outbound" className="h-usage-outbound">
      <h2 id="h-usage-outbound" className="h-settings-section">
        What agents send out
      </h2>
      <SwitchRow
        checked={on}
        onChange={(v) => void set(v ? { phrases: [], secrets: true, ...(guards.outbound?.folder ? { folder: guards.outbound.folder } : {}) } : null)}
        label="Check what Claude Code sends out"
        description="Before a commit, a pull request, an issue or a comment goes out, Hatch reads its text. A secret, or a word you list below, stops it and the agent is told what to take out. Running the same command again lets it through. Off until you turn it on."
      />
      {on && (
        <div className="h-usage-outbound-words">
          <label htmlFor={`${id}-words`} className="h-setting-label">
            Words never to send, one a line
          </label>
          <textarea id={`${id}-words`} className="h-input" rows={3} value={text} placeholder="A client’s name, an internal project name" onChange={(e) => setDraft(e.target.value)} />
          <div className="h-row-actions">
            <Button
              size="sm"
              loading={saving}
              disabled={draft === null || text === saved}
              onClick={() => void set({ phrases, secrets: guards.outbound!.secrets, ...(guards.outbound!.folder ? { folder: guards.outbound!.folder } : {}) })}
            >
              Save words
            </Button>
          </div>
        </div>
      )}
      {stopped > 0 && (
        <p className="h-sessions-note">{`Stopped ${stopped} this week.${passed ? ` ${passed} went through on a second try, so they may have been false alarms.` : ''}${overridden ? ` After ${overridden} of those, you told the agent to go ahead anyway.` : ''}`}</p>
      )}
    </section>
  )
}
