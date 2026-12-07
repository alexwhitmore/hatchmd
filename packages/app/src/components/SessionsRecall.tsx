import type { SessionsBridge } from '@hatch/sessions'
import { useLive } from '../sessionsLive.ts'
import { useStore } from '../store.ts'
import { Button, SwitchRow } from './ui.tsx'

/** Recall at prompt time: past decisions from the same repo, added to prompts they match */
export function Recall({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const recall = useLive(bridge, 'recall', (b) => b.recall?.() ?? Promise.resolve(null))
  if (!recall || !bridge.setRecall || recall.state === 'none') return null
  const set = async (on: boolean) => {
    try {
      await bridge.setRecall?.(on)
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'That could not be changed.', 'warning')
    }
  }
  const asks =
    recall.asks || recall.asksBefore ? ` You asked agents to recall an earlier session ${recall.asks} ${recall.asks === 1 ? 'time' : 'times'} this week, ${recall.asksBefore} the week before.` : ''
  return (
    <section aria-labelledby="h-usage-recall">
      <h2 id="h-usage-recall" className="h-settings-section">
        Past decisions
      </h2>
      {recall.state === 'unsupported' ? (
        <p className="h-sessions-note">This needs a Unix shell, so it isn’t available on Windows yet.</p>
      ) : (
        <SwitchRow
          className="h-usage-recall"
          checked={recall.state === 'on'}
          onChange={(v) => void set(v)}
          label="Remind agents of what you decided"
          description="When a prompt matches something you decided before in the same repo, Hatch adds up to three of your own sentences to it, with the session they came from. A new session also starts with a short brief: how the last sessions there ended, what’s blocked and what you keep saying. Off until you turn it on."
        />
      )}
      {recall.missing && (
        <div className="h-sessions-look">
          <p>On for some of your agents, not all.</p>
          <div className="h-row-actions">
            <Button size="sm" onClick={() => void set(true)}>
              Add to every agent
            </Button>
          </div>
        </div>
      )}
      {(recall.fired > 0 || asks) && (
        <p className="h-sessions-note" role="status">
          {recall.fired > 0
            ? `Added to ${recall.fired} ${recall.fired === 1 ? 'prompt' : 'prompts'} this week, about ${recall.tokens} tokens each. The reply used one ${recall.used} ${recall.used === 1 ? 'time' : 'times'}.`
            : ''}
          {asks}
        </p>
      )}
    </section>
  )
}

/** The sessions search MCP server: agents look up what was decided or tried in this repo before */
export function PastSessions({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const mcp = useLive(bridge, 'mcp', (b) => b.mcp?.() ?? Promise.resolve(null))
  if (!mcp || !bridge.setMcp || mcp.state === 'none') return null
  const set = async (on: boolean) => {
    try {
      await bridge.setMcp?.(on)
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'That could not be changed.', 'warning')
    }
  }
  return (
    <section aria-labelledby="h-usage-mcp">
      <h2 id="h-usage-mcp" className="h-settings-section">
        Past sessions
      </h2>
      {mcp.state === 'unsupported' ? (
        <p className="h-sessions-note">This needs a Unix shell, so it isn’t available on Windows yet.</p>
      ) : (
        <SwitchRow
          className="h-usage-mcp"
          checked={mcp.state === 'on'}
          onChange={(v) => void set(v)}
          label="Let agents search past sessions"
          description="Adds a read-only tool, so an agent can look up what earlier sessions in the same repo asked, did and left open, from Claude Code, Codex, Grok, OpenCode and Antigravity. Only folders you included. Off until you turn it on."
        />
      )}
      {mcp.missing && (
        <div className="h-sessions-look">
          <p>On for some of your agents, not all.</p>
          <div className="h-row-actions">
            <Button size="sm" onClick={() => void set(true)}>
              Add to every agent
            </Button>
          </div>
        </div>
      )}
      {mcp.state === 'on' && mcp.searches > 0 && (
        <p className="h-sessions-note" role="status">
          Agents searched {mcp.searches} {mcp.searches === 1 ? 'time' : 'times'} this week, found something {mcp.found} {mcp.found === 1 ? 'time' : 'times'} and read {mcp.reads}{' '}
          {mcp.reads === 1 ? 'session' : 'sessions'}.
        </p>
      )}
    </section>
  )
}
