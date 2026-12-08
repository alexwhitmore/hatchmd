import {
  addRule,
  addRuleFiles,
  LEARNED_RULE,
  keptOnTheirOwn,
  NOTES_FOLDER,
  noteName,
  type NoteProposal,
  type NotesState,
  type NotesWeek,
  type RepoRules,
  type SessionsBridge,
  RULES_NOTE,
  TOOL_NAMES,
} from '@hatch/sessions'
import { useEffect, useState } from 'react'
import { relativeTime } from '../history.ts'
import { AUTO_KEEP } from '../notesSync.ts'
import { keepLine } from '../notesWork.ts'
import { useLive } from '../sessionsLive.ts'
import { lastPart, why } from '../sessionsText.ts'
import { useAppState, useStore } from '../store.ts'
import { sessionsPath } from '../views.ts'
import { Button, Dialog, Disclosure, SwitchRow } from './ui.tsx'

/**
 * Notes to keep: what the person decided and what agents learned, per repo.
 * Keeping one adds it to that repo's note in "Agent notes", and from then on
 * every agent working in the repo gets it when it matches the task. Hatch
 * keeps them on its own unless the person turns that off (useAutoKeep); lines
 * with a risky command, a link or words aimed at agents always wait here.
 */
export function NotesToKeep({ bridge, home }: { bridge: SessionsBridge; home: string }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const state = useLive(bridge, 'notes', (b) => b.notes?.() ?? Promise.resolve(null))
  const [gone, setGone] = useState<string[]>([])
  const [asked, setAsked] = useState(false)
  const [files, setFiles] = useState<RepoRules[] | null>(null)
  const [auto, setAuto] = useState(() => store.platform.settings.get(AUTO_KEEP, true))
  const [heldOpen, setHeldOpen] = useState(false)
  if (!state || !bridge.keepNote) return null
  // Kept on their own: only the lines held back show, folded away, so there's nothing to clear
  const automatic = new Set(auto ? keptOnTheirOwn(state.proposals).map((p) => p.id) : [])
  const proposals = state.proposals.filter((p) => !gone.includes(p.id) && !automatic.has(p.id))
  const waiting = state.waiting.filter((w) => !gone.includes(w.id))
  const hide = (id: string) => setGone((g) => [...g, id])

  const keep = async (p: NoteProposal) => {
    try {
      if ((await keepLine(store, bridge, p, home)) === 'changed')
        return store.notify(`${noteName(p.repo, () => false).slice(NOTES_FOLDER.length + 1, -3)} changed while this was saving. Try again.`, 'warning')
      hide(p.id)
    } catch (e) {
      store.notify(why(e, 'Hatch couldn’t keep it.'), 'warning')
    }
  }
  const drop = (id: string) => {
    hide(id)
    void bridge.dropNote?.(id).catch(() => {})
  }
  const confirm = (id: string) => {
    hide(id)
    void bridge.keepNote?.(id).catch(() => store.notify('Hatch couldn’t keep it.', 'warning'))
  }
  const keepAll = async (lines: NotesState['waiting']) => {
    for (const w of lines) {
      try {
        await bridge.keepNote?.(w.id)
        hide(w.id)
      } catch (e) {
        return store.notify(why(e, 'Hatch couldn’t keep them all.'), 'warning')
      }
    }
  }
  const look = async () => {
    try {
      const list = (await bridge.ruleFiles?.()) ?? []
      if (list.length) setFiles(list)
      else store.notify('No rules files with anything new')
    } catch (e) {
      store.notify(why(e, 'Hatch couldn’t read the rules files.'), 'warning')
    }
  }
  const bring = async (r: RepoRules) => {
    if (!vault) return
    const path = vault.allNotes().find((n) => n.path.startsWith(`${NOTES_FOLDER}/`) && n.frontmatter.repo === r.repo)?.path ?? noteName(r.repo, (name) => vault.has(name))
    try {
      const before = await store.currentText(path)
      const done = await store.applyProposal({ path, before, after: addRuleFiles(before, r) }, 'Rules added')
      if (done === 'changed') return store.notify(`${noteTitle(path)} changed while this was saving. Try again.`, 'warning')
      const left = files?.filter((x) => x.repo !== r.repo) ?? []
      setFiles(left.length ? left : null)
    } catch (e) {
      store.notify(why(e, 'Hatch couldn’t add them.'), 'warning')
    }
  }
  const askAgents = async () => {
    const before = await store.currentText(RULES_NOTE)
    if (!before?.includes(LEARNED_RULE)) {
      const r = await store.applyProposal({ path: RULES_NOTE, before, after: addRule(before, LEARNED_RULE) }, 'Agent rule added')
      if (r === 'changed') return store.notify('Agent rules changed while this was saving. Try again.', 'warning')
    }
    setAsked(true)
  }
  return (
    <section className="h-sessions-notes" aria-labelledby="h-sessions-notes">
      <div className="h-sessions-rules">
        <div>
          <h2 id="h-sessions-notes">Notes to keep</h2>
          <p>
            What you decided and what agents learned, in each repo. Keep one and every agent working in that repo gets it when it fits the task, from the repo’s note in “{NOTES_FOLDER}”.
            {!state.reaching && ' Agents get kept notes once “Remind agents of what you decided” is on, in Usage.'}
          </p>
          {state.week && (state.week.sessions > 0 || state.week.repeats > 0) && <p>{weekLine(state.week)}</p>}
          <SwitchRow
            label="Keep notes on their own"
            description="Your decisions and what agents learn go to the repo’s note on their own. Lines that could steer an agent are held back. Delete a line in its note to take it back."
            checked={auto}
            onChange={(v) => {
              setAuto(v)
              store.platform.settings.set(AUTO_KEEP, v)
            }}
          />
        </div>
        <div className="h-row-actions">
          {bridge.ruleFiles && (
            <Button tooltip="Rules your repos keep in CLAUDE.md, AGENTS.md and Cursor’s files" onClick={() => void look()}>
              Import rules files
            </Button>
          )}
          <LearnedRule asked={asked} onAsk={() => void askAgents()} />
        </div>
      </div>
      {proposals.length === 0 && waiting.length === 0 ? (
        <p className="h-sessions-empty">
          {auto ? 'Hatch keeps what you decide and what agents learn on its own.' : 'Nothing to keep right now. Decisions you make and lines agents mark “Learned:” show up here.'}
        </p>
      ) : auto ? (
        <Disclosure
          open={heldOpen}
          onToggle={() => setHeldOpen((o) => !o)}
          summary={`${times(proposals.length + waiting.length, 'line', 'lines')} held back from agents: added outside Hatch, or with a command, a link or words that could steer an agent. New ones clear after a week.`}
        >
          <ul className="h-sessions-list h-corrections" aria-label="Notes to keep">
            {together(waiting).map(([path, lines]) => (
              <li key={`all${path}`}>
                <section className="h-correction" aria-label={`Lines in ${noteTitle(path)}`}>
                  <p className="h-correction-said">
                    {times(lines.length, 'line', 'lines')} in {noteTitle(path)} can be kept together. Read them below first.
                  </p>
                  <div className="h-correction-actions">
                    <span className="h-correction-buttons">
                      <Button onClick={() => void keepAll(lines)}>Keep all {lines.length}</Button>
                    </span>
                  </div>
                </section>
              </li>
            ))}
            {waiting.map((w) => (
              <li key={`w${w.id}`}>
                <section className="h-correction" aria-label="A line Hatch wasn’t told to keep">
                  <p className="h-correction-said">Added or changed outside Hatch. Agents don’t get it until it’s kept.</p>
                  <button type="button" className="h-correction-quote" onClick={() => store.open(w.path)}>
                    <span className="h-correction-text">{w.text}</span>
                    <span className="h-correction-from">In {w.path.slice(NOTES_FOLDER.length + 1, -3)}</span>
                  </button>
                  {w.check && <p className="h-correction-check">It has a command, a link or words aimed at agents. Read it before you keep it.</p>}
                  <div className="h-correction-actions">
                    <span className="h-correction-buttons">
                      <Button onClick={() => drop(w.id)}>Leave out</Button>
                      <Button variant="primary" onClick={() => confirm(w.id)}>
                        Keep
                      </Button>
                    </span>
                  </div>
                </section>
              </li>
            ))}
            {proposals.map((p) => (
              <li key={p.id}>
                <section className="h-correction" aria-label={p.from === 'person' ? 'Something you decided' : `Something ${TOOL_NAMES[p.tool]} learned`}>
                  <p className="h-correction-said">{p.from === 'person' ? `You decided, in ${lastPart(p.folder)}` : `${TOOL_NAMES[p.tool]} learned, in ${lastPart(p.folder)}`}</p>
                  <button type="button" className="h-correction-quote" onClick={() => store.open(sessionsPath({ id: p.session }))}>
                    <span className="h-correction-text">{p.text}</span>
                    <span className="h-correction-from">
                      {TOOL_NAMES[p.tool]}, {relativeTime(p.at)}
                    </span>
                  </button>
                  {p.check && <p className="h-correction-check">It has a command, a link or words aimed at agents. Read it before you keep it.</p>}
                  <div className="h-correction-actions">
                    <span className="h-correction-buttons">
                      <Button onClick={() => drop(p.id)}>Drop</Button>
                      <Button variant="primary" tooltip={`Adds it to ${noteName(p.repo, () => false).slice(NOTES_FOLDER.length + 1, -3)} in ${NOTES_FOLDER}`} onClick={() => void keep(p)}>
                        Keep
                      </Button>
                    </span>
                  </div>
                </section>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : (
        <ul className="h-sessions-list h-corrections" aria-label="Notes to keep">
          {together(waiting).map(([path, lines]) => (
            <li key={`all${path}`}>
              <section className="h-correction" aria-label={`Lines in ${noteTitle(path)}`}>
                <p className="h-correction-said">
                  {times(lines.length, 'line', 'lines')} in {noteTitle(path)} can be kept together. Read them below first.
                </p>
                <div className="h-correction-actions">
                  <span className="h-correction-buttons">
                    <Button onClick={() => void keepAll(lines)}>Keep all {lines.length}</Button>
                  </span>
                </div>
              </section>
            </li>
          ))}
          {waiting.map((w) => (
            <li key={`w${w.id}`}>
              <section className="h-correction" aria-label="A line Hatch wasn’t told to keep">
                <p className="h-correction-said">Added or changed outside Hatch. Agents don’t get it until it’s kept.</p>
                <button type="button" className="h-correction-quote" onClick={() => store.open(w.path)}>
                  <span className="h-correction-text">{w.text}</span>
                  <span className="h-correction-from">In {w.path.slice(NOTES_FOLDER.length + 1, -3)}</span>
                </button>
                {w.check && <p className="h-correction-check">It has a command, a link or words aimed at agents. Read it before you keep it.</p>}
                <div className="h-correction-actions">
                  <span className="h-correction-buttons">
                    <Button onClick={() => drop(w.id)}>Leave out</Button>
                    <Button variant="primary" onClick={() => confirm(w.id)}>
                      Keep
                    </Button>
                  </span>
                </div>
              </section>
            </li>
          ))}
          {proposals.map((p) => (
            <li key={p.id}>
              <section className="h-correction" aria-label={p.from === 'person' ? 'Something you decided' : `Something ${TOOL_NAMES[p.tool]} learned`}>
                <p className="h-correction-said">{p.from === 'person' ? `You decided, in ${lastPart(p.folder)}` : `${TOOL_NAMES[p.tool]} learned, in ${lastPart(p.folder)}`}</p>
                <button type="button" className="h-correction-quote" onClick={() => store.open(sessionsPath({ id: p.session }))}>
                  <span className="h-correction-text">{p.text}</span>
                  <span className="h-correction-from">
                    {TOOL_NAMES[p.tool]}, {relativeTime(p.at)}
                  </span>
                </button>
                {p.check && <p className="h-correction-check">It has a command, a link or words aimed at agents. Read it before you keep it.</p>}
                <div className="h-correction-actions">
                  <span className="h-correction-buttons">
                    <Button onClick={() => drop(p.id)}>Drop</Button>
                    <Button variant="primary" tooltip={`Adds it to ${noteName(p.repo, () => false).slice(NOTES_FOLDER.length + 1, -3)} in ${NOTES_FOLDER}`} onClick={() => void keep(p)}>
                      Keep
                    </Button>
                  </span>
                </div>
              </section>
            </li>
          ))}
        </ul>
      )}
      {files && <RulesFiles files={files} onAdd={(r) => void bring(r)} onClose={() => setFiles(null)} />}
    </section>
  )
}

const noteTitle = (path: string) => path.slice(NOTES_FOLDER.length + 1, -3)

/** Lines of a note that can be kept in one press: three or more, none that needs reading on its own */
function together(waiting: NotesState['waiting']): [string, NotesState['waiting']][] {
  const by = new Map<string, NotesState['waiting']>()
  for (const w of waiting) if (!w.care) by.set(w.path, [...(by.get(w.path) ?? []), w])
  return [...by].filter(([, lines]) => lines.length > 2)
}

/** The repos with rules files, each added to its note on its own. Added lines wait in the list until they're kept */
function RulesFiles({ files, onAdd, onClose }: { files: RepoRules[]; onAdd: (r: RepoRules) => void; onClose: () => void }) {
  return (
    <Dialog open title="Import rules files" onClose={onClose}>
      <p>Adds them to each repo’s note in “{NOTES_FOLDER}”. Agents get a line once you keep it. The files stay as they are.</p>
      <ul className="h-sessions-list" aria-label="Repos with rules files">
        {files.map((r) => (
          <li key={r.repo}>
            <section className="h-correction" aria-label={r.folder}>
              <p className="h-correction-said">{r.folder}</p>
              <p className="h-correction-from">{r.files.map((f) => `${f.name}: ${times(f.rules.length, 'rule', 'rules')}`).join(', ')}</p>
              <div className="h-correction-actions">
                <span className="h-correction-buttons">
                  <Button onClick={() => onAdd(r)}>Add to note</Button>
                </span>
              </div>
            </section>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

const times = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What kept notes did this week, in one sentence or two */
function weekLine(w: NotesWeek): string {
  const parts: string[] = []
  if (w.sessions) {
    let s = `In the last 7 days kept notes went to ${times(w.sessions, 'session', 'sessions')}, and agents used them in ${w.used}.`
    if (w.done || w.blocked) s += ` ${w.done} ended done and ${w.blocked} blocked.`
    parts.push(s)
  }
  parts.push(w.repeats ? `You told an agent something a kept note already said ${times(w.repeats, 'time', 'times')}.` : 'You didn’t have to repeat anything a kept note says.')
  return parts.join(' ')
}

/** Agents write "Learned:" lines when Agent rules ask them to */
function LearnedRule({ asked, onAsk }: { asked: boolean; onAsk: () => void }) {
  const mtime = useAppState((s) => s.vault?.get(RULES_NOTE)?.mtime)
  const store = useStore()
  const [has, setHas] = useState(true)
  // The note's text is on disk, outside React: read again when it changes
  useEffect(() => {
    let live = true
    void store.currentText(RULES_NOTE).then((t) => live && setHas(!!t?.includes(LEARNED_RULE)))
    return () => {
      live = false
    }
  }, [store, mtime])
  if (asked || has) return null
  return (
    <Button tooltip="Adds a line to Agent rules asking agents to end their work with what they learned" onClick={onAsk}>
      Ask agents for them
    </Button>
  )
}
