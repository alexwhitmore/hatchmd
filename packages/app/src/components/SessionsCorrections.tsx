import {
  addRule,
  bannedCommand,
  ladder,
  type Correction,
  type Guard,
  type CorrectionsLook,
  type FileChangePreview,
  type FollowUp,
  readRules,
  type ReplayOutcome,
  RULES_NOTE,
  type SessionsBridge,
  type SessionsStatus,
  TOOL_NAMES,
} from '@hatch/sessions'
import { useId, useState } from 'react'
import { relativeTime } from '../history.ts'
import { useLive } from '../sessionsLive.ts'
import { lastPart, sinceWords, tilde, why as why_ } from '../sessionsText.ts'
import { useAppState, useStore } from '../store.ts'
import { sessionsPath } from '../views.ts'
import { DiffView, noteDiff } from './DiffView.tsx'
import { KnownErrors, ReviewChecks } from './SessionsReviews.tsx'
import { SkillsRow } from './SessionsSkills.tsx'
import { NotesToKeep } from './SessionsNotes.tsx'
import { Icon } from './Icon.tsx'
import { Button, Dialog, Disclosure, IconButton, Segmented, SwitchRow } from './ui.tsx'

/**
 * Corrections: what the person keeps telling agents, offered as rules for
 * the note "Agent rules", and how each rule they added is doing since. An
 * optional check by their own Claude Code says which suggestions are lasting
 * rules and words them better.
 */

const DISMISSED = 'sessions:dismissed'
const EVERY: { value: string; label: string }[] = [
  { value: '1', label: 'Daily' },
  { value: '7', label: 'Weekly' },
  { value: '14', label: 'Every 2 weeks' },
]

/** A repo's top folder, from git's common directory */
const repoFolder = (repo: string) => repo.replace(/[\\/]\.git[\\/]?$/, '')

export function Corrections({ bridge, status }: { bridge: SessionsBridge; status?: SessionsStatus }) {
  const store = useStore()
  const home = status?.home ?? ''
  const look = useLive(bridge, 'corrections', (b) => b.corrections())
  const [fresh, setFresh] = useState<CorrectionsLook | null>(null)
  const [looking, setLooking] = useState(false)
  // A look asked for here is newer than the one read before it
  const latest = fresh && (!look || fresh.at > look.at) ? fresh : look
  const list = latest?.list
  const [dismissed, setDismissed] = useState<string[]>(() => store.platform.settings.get(DISMISSED, []))
  const [added, setAdded] = useState<string[]>([])
  const [doubtOpen, setDoubtOpen] = useState(false)
  const [preview, setPreview] = useState<FileChangePreview[] | null>(null)
  const [busy, setBusy] = useState(false)
  const rulesNote = useAppState((s) => s.vault?.get(RULES_NOTE))
  const dismiss = (id: string) => {
    const next = [...dismissed, id].slice(-500)
    store.platform.settings.set(DISMISSED, next)
    setDismissed(next)
  }
  const open = (list ?? []).filter((c) => !dismissed.includes(c.id) && !added.includes(c.id))
  // Claude Code thought these were one-offs: still there, out of the way
  const shown = open.filter((c) => c.check?.keep !== false)
  const doubted = open.filter((c) => c.check?.keep === false)

  const accept = async (c: Correction, rule: string, here: boolean) => {
    const before = await store.currentText(RULES_NOTE)
    const after = addRule(before, rule, here && c.repo ? repoFolder(c.repo) : undefined)
    const r = await store.applyProposal({ path: RULES_NOTE, before, after }, 'Agent rule added')
    if (r === 'changed') return store.notify('Agent rules changed while this was saving. Try again.', 'warning')
    setAdded([...added, c.id])
    store.notify('Added to Agent rules')
    // From now on each look says whether you still have to say it
    // Hatch's own wording too, so what you keep saying still matches after a rewrite
    await bridge.trackRule({ id: c.id, rule, at: Date.now(), ...(here && c.repo ? { repo: c.repo } : {}), ...(rule !== c.rule ? { from: c.rule } : {}) }).catch(() => {})
  }
  const replays = useLive(bridge, 'replays', (b) => b.replays?.() ?? Promise.resolve(null))
  const replay = bridge.replay ? (id: string, rule: string) => void bridge.replay?.(id, rule).catch((e: unknown) => store.notify(why_(e, 'The replay couldn’t start.'), 'warning')) : undefined
  const guards = useLive(bridge, 'guards', (b) => b.guards?.() ?? Promise.resolve({ list: [], missing: [] }))
  const block = async (command: string, why: string, folder?: string) => {
    try {
      await bridge.addGuard?.({ command, why, ...(folder ? { folder } : {}) })
    } catch (e) {
      store.notify(why_(e, 'Hatch couldn’t block it.'), 'warning')
    }
  }
  const lookNow = async () => {
    setLooking(true)
    try {
      setFresh(await bridge.corrections(true))
    } catch {
      store.notify('Hatch couldn’t look for corrections.', 'warning')
    } finally {
      setLooking(false)
    }
  }
  const setCheck = (on: boolean) => void bridge.setCheck(on).catch(() => store.notify('That could not be changed.', 'warning'))
  const update = async () => {
    setBusy(true)
    try {
      const text = (await store.currentText(RULES_NOTE)) ?? ''
      const changes = await bridge.previewRules(readRules(text))
      if (!changes.length) store.notify('Every agent already has these rules.')
      else setPreview(changes)
    } finally {
      setBusy(false)
    }
  }
  const apply = async () => {
    const text = (await store.currentText(RULES_NOTE)) ?? ''
    setBusy(true)
    try {
      const n = await bridge.applyRules(readRules(text))
      if (n === -2) {
        store.notify('Too many rules to confirm in one go. Shorten “Agent rules” to about 40 lines.', 'warning')
        return
      }
      if (n < 0) return
      setPreview(null)
      store.notify(n === 1 ? 'Updated 1 file' : `Updated ${n} files`)
    } catch {
      store.notify('The agents’ files could not be updated.', 'warning')
    } finally {
      setBusy(false)
    }
  }
  const card = (c: Correction) => (
    <li key={c.id}>
      <CorrectionCard
        c={c}
        home={home}
        onAccept={(rule, here) => void accept(c, rule, here)}
        onDismiss={() => dismiss(c.id)}
        onBlock={bridge.addGuard ? (command, why, folder) => void block(command, why, folder) : undefined}
        replays={replays}
        onReplay={replay}
      />
    </li>
  )

  return (
    <div className="h-sessions-all h-sessions-corrections">
      <div className="h-sessions-rules">
        <div>
          <h2>Agent rules</h2>
          <p>Rules you keep in the note “Agent rules” go to Claude Code, Codex and Grok, in each one’s personal instructions file. Your projects’ own files are never changed.</p>
        </div>
        <div className="h-row-actions">
          {rulesNote && <Button onClick={() => store.open(RULES_NOTE)}>Open note</Button>}
          <Button variant="primary" loading={busy && !preview} onClick={() => void update()} disabled={!rulesNote}>
            Update agents
          </Button>
        </div>
      </div>
      <SkillsRow bridge={bridge} />
      <NotesToKeep bridge={bridge} home={home} />
      {latest && (
        <div className="h-sessions-look">
          <p>Hatch last looked {sinceWords(latest.at)} for things you told agents more than once in the last 30 days.</p>
          <div className="h-row-actions">
            {status && (
              <Segmented
                label="How often Hatch looks"
                value={String(status.correctionsEvery)}
                options={EVERY}
                onChange={(v) => void bridge.setCorrectionsEvery(Number(v) as 1 | 7 | 14).catch(() => store.notify('That could not be changed.', 'warning'))}
              />
            )}
            <Button loading={looking} onClick={() => void lookNow()}>
              Look now
            </Button>
          </div>
        </div>
      )}
      {status?.claudeFound && (
        <SwitchRow
          className="h-sessions-check"
          checked={status.checkWithClaude}
          label="Check with Claude Code"
          onChange={setCheck}
          description="Your own Claude Code reads each suggestion and what you said, then says which are lasting rules and words them. It sends them to Anthropic with your Claude Code sign-in. Off until you turn it on."
        />
      )}
      <div role="status">
        {latest?.checking && status?.checkWithClaude && <p className="h-sessions-note">Claude Code is checking these suggestions.</p>}
        {latest?.checkError && status?.checkWithClaude && (
          <p className="h-sessions-note">
            <Icon name="alert" size={14} />
            <span>The check with Claude Code didn’t work: {latest.checkError}</span>
          </p>
        )}
      </div>
      {list && shown.length === 0 ? (
        <p className="h-sessions-empty">
          {list.length
            ? 'You’ve been through every correction.'
            : 'No repeated corrections in the last 30 days. When you tell agents the same thing in a few sessions, it shows up here as a rule to keep.'}
        </p>
      ) : (
        <ul className="h-sessions-list h-corrections" aria-label="Corrections">
          {shown.map(card)}
        </ul>
      )}
      {doubted.length > 0 && (
        <Disclosure
          className="h-corrections-doubted"
          summary={`Claude Code thinks ${doubted.length === 1 ? 'this one is' : `these ${doubted.length} are`} not a lasting rule`}
          open={doubtOpen}
          onToggle={() => setDoubtOpen(!doubtOpen)}
        >
          <ul className="h-sessions-list h-corrections" aria-label="Probably not rules">
            {doubted.map(card)}
          </ul>
        </Disclosure>
      )}
      {latest?.reviews && latest.reviews.length > 0 && <ReviewChecks list={latest.reviews} home={home} />}
      <KnownErrors list={latest?.knownErrors} home={home} />
      {guards && guards.list.length > 0 && (
        <Guards
          list={guards.list}
          missing={guards.missing}
          home={home}
          onRemove={(id) => void bridge.removeGuard?.(id).catch(() => store.notify('Hatch couldn’t take it out.', 'warning'))}
          onEverywhere={bridge.guardEverywhere ? () => void bridge.guardEverywhere?.().catch((e: unknown) => store.notify(why_(e, 'Hatch couldn’t add the hook.'), 'warning')) : undefined}
        />
      )}
      {latest && latest.followUps.length > 0 && <FollowUps list={latest.followUps} home={home} onStop={(id) => void bridge.untrackRule(id).catch(() => {})} />}
      <Dialog open={!!preview} onClose={() => setPreview(null)} title="Update agents" className="h-sessions-dialog h-sessions-preview">
        <div className="h-sessions-dialog-body">
          <p className="h-settings-intro">Hatch puts these rules between its own markers. The rest of each file stays as it is.</p>
          {preview?.map((p) => (
            <section key={p.file} className="h-sessions-preview-file">
              <h3>{p.file}</h3>
              <DiffView diff={noteDiff(p.before, p.after)} label={`Changes to ${p.file}`} />
            </section>
          ))}
        </div>
        <div className="h-confirm-actions">
          <Button data-autofocus onClick={() => setPreview(null)}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void apply()}>
            Update {preview?.length === 1 ? '1 file' : `${preview?.length ?? 0} files`}
          </Button>
        </div>
      </Dialog>
    </div>
  )
}

/** "Not said again in 12 sessions" or "Said 2 times since, in 9 sessions" */
function followUpText(f: FollowUp): string {
  if (!f.sessions) return 'No sessions since you added it yet.'
  const runs = f.sessions === 1 ? '1 session' : `${f.sessions} sessions`
  if (!f.said) return `Not said again in ${runs} since.`
  return `Said ${f.said === 1 ? 'once' : `${f.said} times`} since, in ${runs}. Agents may not be reading it, or it needs clearer words.`
}

function FollowUps({ list, home, onStop }: { list: FollowUp[]; home: string; onStop(id: string): void }) {
  return (
    <section className="h-sessions-followups" aria-labelledby="h-sessions-followups">
      <h2 id="h-sessions-followups" className="h-settings-section">
        Rules you added
      </h2>
      <ul className="h-sessions-list">
        {list
          .toSorted((a, b) => b.said - a.said || b.at - a.at)
          .map((f) => (
            <li key={f.id} className={`h-followup${f.said ? ' is-again' : ''}`}>
              <div className="h-followup-text">
                <span className="h-followup-rule">{f.rule}</span>
                <span className="h-followup-meta">
                  {f.repo ? `In ${tilde(repoFolder(f.repo), home)}, added` : 'Added'} {sinceWords(f.at)}. {followUpText(f)}
                </span>
              </div>
              <IconButton icon="x" label={`Stop following “${f.rule}”`} onClick={() => onStop(f.id)} />
            </li>
          ))}
      </ul>
    </section>
  )
}

function CorrectionCard({
  c,
  home,
  onAccept,
  onDismiss,
  onBlock,
  replays,
  onReplay,
}: {
  c: Correction
  home: string
  onAccept(rule: string, here: boolean): void
  onDismiss(): void
  onBlock?: (command: string, why: string, folder?: string) => void
  replays?: Replays | null
  onReplay?: (id: string, rule: string) => void
}) {
  const store = useStore()
  const id = useId()
  // Claude Code's wording, when it checked, is the better start. The check can land after the card shows
  const [edited, setRule] = useState<string | null>(null)
  const rule = edited ?? c.check?.rule ?? c.rule
  const [here, setHere] = useState(!!c.repo)
  const [open, setOpen] = useState(false)
  const repo = c.repo ? repoFolder(c.repo) : null
  return (
    <section className="h-correction" aria-labelledby={`${id}-said`}>
      <p className="h-correction-said" id={`${id}-said`}>
        {c.strong ? `Said ${c.count === 1 ? 'once' : `${c.count} times`}, as a standing rule` : `Said ${c.count} times in ${c.sessions} sessions`}, to {c.tools.map((t) => TOOL_NAMES[t]).join(' and ')}
      </p>
      <label className="h-visually-hidden" htmlFor={`${id}-rule`}>
        Rule
      </label>
      <textarea id={`${id}-rule`} className="h-input h-correction-rule" rows={2} value={rule} onChange={(e) => setRule(e.target.value)} />
      {c.check?.why && <p className="h-correction-check">Claude Code: {c.check.why}</p>}
      {c.check?.rule && c.check.rule !== c.rule && <p className="h-correction-check">Hatch suggested: {c.rule}</p>}
      {c.existing && (
        <p className="h-correction-check h-correction-existing">
          Already in {tilde(c.existing.file, home)}: “{c.existing.line}”. Agents had it and still needed telling, so another line won’t help. Make it stronger or clearer.
        </p>
      )}
      <FixLevel rule={rule} onBlock={onBlock ? (command) => onBlock(command, rule.trim(), here && repo ? repo : undefined) : undefined} />
      {onReplay && replays?.available && <Replay c={c} state={replays} onReplay={() => onReplay(c.id, rule.trim())} />}
      <Disclosure summary={`What you said, ${c.evidence.length} ${c.evidence.length === 1 ? 'time' : 'times'}`} open={open} onToggle={() => setOpen(!open)}>
        {c.evidence.map((e) => (
          <button key={`${e.session}${e.at}`} type="button" className="h-correction-quote" onClick={() => store.open(sessionsPath({ id: e.session }))}>
            <span className="h-correction-text">{e.text}</span>
            <span className="h-correction-from">
              {TOOL_NAMES[e.tool]}, {relativeTime(e.at)}
            </span>
          </button>
        ))}
      </Disclosure>
      <div className="h-correction-actions">
        {repo && (
          <Segmented
            label="Where it applies"
            value={here ? 'here' : 'all'}
            options={[
              { value: 'here', label: `In ${lastPart(repo)}` },
              { value: 'all', label: 'Everywhere' },
            ]}
            onChange={(v) => setHere(v === 'here')}
          />
        )}
        <span className="h-correction-buttons">
          <Button onClick={onDismiss}>Dismiss</Button>
          <Button variant="primary" disabled={!rule.trim()} tooltip={repo && here ? `Only when working in ${tilde(repo, home)}` : undefined} onClick={() => onAccept(rule.trim(), here)}>
            Add to rules
          </Button>
        </span>
      </div>
    </section>
  )
}

const LEVELS = { guard: 'Block it', check: 'Make it a check', rule: 'Add it as a rule' } as const

/** The strongest fix that fits this rule, worked out from its words as they're edited */
function FixLevel({ rule, onBlock }: { rule: string; onBlock?: (command: string) => void }) {
  const l = ladder(rule)
  return (
    <div className={`h-correction-level is-${l.level}`}>
      <p>
        <strong>Best fix: {LEVELS[l.level].toLowerCase()}.</strong> {l.why}
      </p>
      {l.command && onBlock && (
        <Button size="sm" onClick={() => onBlock(l.command!)}>
          Block {l.command}
        </Button>
      )}
    </div>
  )
}

type Replays = Awaited<ReturnType<NonNullable<SessionsBridge['replays']>>>

/**
 * Replays the real prompts that led to a banned command, without the rule and
 * then with it, so the person sees whether the rule would have stopped it.
 * Only for rules that ban a command, the one kind a replay can score.
 */
function Replay({ c, state, onReplay }: { c: Correction; state: Replays; onReplay(): void }) {
  const command = bannedCommand(c.rule)
  if (!command) return null
  const running = state.running
  const mine = running?.id === c.id
  const done = state.results[c.id]
  const error = state.error?.id === c.id ? state.error : null
  const lines: string[] = []
  if (mine) lines.push(`Replaying, run ${Math.min(running.done + 1, running.total)} of ${running.total}.`)
  else if (error && (!done || error.at > done.at)) lines.push(error.message)
  if (!mine && done) lines.push(replayLine(done, command))
  if (!lines.length) lines.push(`Test it first: Hatch can replay the prompts that led to ${command}, with and without this rule.`)
  return (
    <div className="h-correction-level h-correction-replay" aria-live="polite">
      <p>{lines.join(' ')}</p>
      <Button size="sm" loading={mine} disabled={!!running} tooltip={running && !mine ? 'Another replay is running' : 'Asks before it starts, with the cost'} onClick={onReplay}>
        {done ? 'Replay again' : 'Replay real prompts'}
      </Button>
    </div>
  )
}

/** "Replayed 2h ago: without the rule, 3 of 4 runs tried npm. With it, 0 of 4. $0.84." */
function replayLine(o: ReplayOutcome, command: string): string {
  const when = `Replayed ${relativeTime(o.at)}`
  const cost = `$${o.costUsd.toFixed(2)}.`
  const failed = o.failed ? ` ${o.failed} ${o.failed === 1 ? 'run' : 'runs'} didn’t finish and aren’t counted.` : ''
  if (!o.before.runs) return `${when}: none of the runs finished, so there’s no result. ${cost}`
  if (o.unreproduced) return `${when}: none of the ${o.before.runs} runs without the rule tried ${command}, so there was nothing to test.${failed} ${cost}`
  return `${when}: without the rule, ${o.before.tried} of ${o.before.runs} runs tried ${command}. With it, ${o.after.tried} of ${o.after.runs}.${failed} ${cost}`
}

/** Commands agents are stopped from running, each with a way to take it out */
function Guards({
  list,
  missing,
  home,
  onRemove,
  onEverywhere,
}: {
  list: (Guard & { stopped: number; overridden?: number })[]
  missing: string[]
  home: string
  onRemove(id: string): void
  onEverywhere?: () => void
}) {
  return (
    <section className="h-sessions-followups h-sessions-guards" aria-labelledby="h-sessions-guards">
      <h2 id="h-sessions-guards" className="h-settings-section">
        Blocked commands
      </h2>
      {missing.length > 0 && (
        <div className="h-sessions-look h-sessions-guards-missing">
          <p>{`Not guarded yet: ${missing.join(', ')}. Agents there can still run these.`}</p>
          {onEverywhere && (
            <div className="h-row-actions">
              <Button size="sm" onClick={onEverywhere}>
                Guard every account
              </Button>
            </div>
          )}
        </div>
      )}
      <ul className="h-sessions-list">
        {list.map((g) => (
          <li key={g.id} className="h-followup">
            <div className="h-followup-text">
              <code className="h-followup-rule">{g.command}</code>
              <span className="h-followup-meta">
                {g.folder ? `In ${tilde(g.folder, home)}. ` : 'Everywhere. '}
                {g.stopped ? `Stopped an agent ${g.stopped} ${g.stopped === 1 ? 'time' : 'times'} this week. ` : ''}
                {g.overridden ? `After ${g.overridden} of those, you told it to go ahead anyway, so it may be blocking more than you meant. ` : ''}
                {g.why}
              </span>
            </div>
            <IconButton icon="x" label={`Stop blocking ${g.command}`} onClick={() => onRemove(g.id)} />
          </li>
        ))}
      </ul>
    </section>
  )
}
