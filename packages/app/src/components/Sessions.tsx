import {
  ago,
  type Card,
  collisionText,
  COLUMNS,
  continuePrompt,
  type SessionDetail,
  type SessionsBridge,
  type SessionsStatus,
  type SessionSummary,
  type Tool,
  TOOL_NAMES,
  type Turn,
} from '@hatch/sessions'
import { type KeyboardEvent, useEffect, useId, useMemo, useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { Markdown } from '../ai/ChatPanel.tsx'
import { relativeTime } from '../history.ts'
import { LIST_TOOLS, lastPart, tilde, toolName, TOOLS } from '../sessionsText.ts'
import { useStore } from '../store.ts'
import { type SessionsTab, sessionsPath, sessionsPlace } from '../views.ts'
import { Icon } from './Icon.tsx'
import { Corrections } from './SessionsCorrections.tsx'
import { Usage } from './SessionsUsage.tsx'
import { SessionsSetup } from './SessionsSetup.tsx'
import { Button, Confirm, Disclosure, Menu, MenuButton, Segmented } from './ui.tsx'
import { menuAssistants, openAgentWith } from '../ai/sendTo.ts'

/**
 * Agent sessions (desktop): what Claude Code, Codex and Grok did on this
 * computer. A board of the ones running now, every session to search, one
 * session's whole story, and the corrections that keep coming up, offered
 * as rules for every agent. The data comes from the desktop shell
 * (apps/desktop/main/sessions.ts), which reads each tool's own files.
 */

const TABS: { value: SessionsTab; label: string }[] = [
  { value: 'board', label: 'Board' },
  { value: 'all', label: 'All sessions' },
  { value: 'corrections', label: 'Corrections' },
  { value: 'usage', label: 'Usage' },
]

export function Sessions({ path }: { path: string }) {
  const { platform } = useStore()
  if (platform.sessions) return <SessionsIn bridge={platform.sessions} path={path} />
  return platform.kind === 'web' ? <SessionsElsewhere /> : null
}

/** In a browser: what the page does, and that it needs the desktop app, so the feature is found, not hidden */
function SessionsElsewhere() {
  return (
    <div className="h-sessions">
      <div className="h-board-bar h-sessions-bar">
        <div className="h-board-title">
          <Icon name="command" size={16} />
          <h1>Agent sessions</h1>
        </div>
      </div>
      <div className="h-sessions-elsewhere">
        <p>
          See what Claude Code, Codex and Grok did on your computer: a board of the sessions running now, every session to search, the corrections you keep making turned into rules, guards that stop
          commands you never want run, and how your agents are used.
        </p>
        <p>It reads the agents’ files on your computer, which a browser can’t, so it’s in the Hatch desktop app. Open Agent sessions there, in the sidebar.</p>
      </div>
    </div>
  )
}

function SessionsIn({ bridge, path }: { bridge: SessionsBridge; path: string }) {
  const store = useStore()
  // The sidebar's count reads sessions from now on
  useEffect(() => store.platform.settings.set('sessions:used', true), [store])
  const place = sessionsPlace(path)
  const [setup, setSetup] = useState(false)
  const status = useLive(bridge, 'status', (b) => b.status())
  if (place.id !== undefined) return <SessionPage key={place.id} bridge={bridge} id={place.id} home={status?.home ?? ''} />
  const tab = place.tab
  return (
    <div className="h-sessions">
      <div className="h-board-bar h-sessions-bar">
        <div className="h-board-title">
          <Icon name="command" size={16} />
          <h1>Agent sessions</h1>
          {status && (
            <span className="h-board-total">
              {status.count} {status.count === 1 ? 'session' : 'sessions'}
            </span>
          )}
        </div>
        <div className="h-board-tools">
          <Segmented label="Show" value={tab} options={TABS} onChange={(t) => store.open(sessionsPath({ tab: t }), { push: false })} />
          <Button icon="settings" onClick={() => setSetup(true)}>
            Set up
          </Button>
        </div>
      </div>
      {status && <Notices status={status} onSetup={() => setSetup(true)} />}
      {tab === 'board' && <Board bridge={bridge} status={status} onSetup={() => setSetup(true)} />}
      {tab === 'all' && <AllSessions bridge={bridge} home={status?.home ?? ''} />}
      {tab === 'corrections' && <Corrections bridge={bridge} status={status} />}
      {tab === 'usage' && <Usage bridge={bridge} status={status} />}
      {status && <SessionsSetup open={setup} onClose={() => setSetup(false)} bridge={bridge} status={status} />}
    </div>
  )
}

function Notices({ status, onSetup }: { status: SessionsStatus; onSetup(): void }) {
  const fresh = status.newFolders.length
  const first = Object.keys(status.folders).length === 0
  return (
    <>
      {status.locked && (
        <p className="h-sessions-note">
          <Icon name="lock" size={14} />
          <span>The keychain didn’t open Hatch’s copy, so sessions are read again into memory for now. Nothing was deleted. Restart Hatch to try again.</span>
        </p>
      )}
      {!status.encrypted && !status.locked && (
        <p className="h-sessions-note">
          <Icon name="lock" size={14} />
          <span>This computer has no keychain for Hatch to lock its copy with, so sessions are kept in memory only and read again each time Hatch opens.</span>
        </p>
      )}
      {fresh > 0 && (
        <div className="h-sessions-note">
          <Icon name="folder" size={14} />
          <span>
            {first
              ? `Agents have worked in ${fresh} ${fresh === 1 ? 'folder' : 'folders'} on this computer. Choose which ones Hatch reads. It reads no session in a folder until you include it.`
              : `${fresh} new ${fresh === 1 ? 'folder has' : 'folders have'} sessions. Hatch reads them once you say so.`}
          </span>
          <Button variant={first ? 'primary' : 'default'} onClick={onSetup}>
            Choose folders
          </Button>
        </div>
      )}
    </>
  )
}

// -- Board -------------------------------------------------------------------------

function Board({ bridge, status, onSetup }: { bridge: SessionsBridge; status?: SessionsStatus; onSetup(): void }) {
  const store = useStore()
  const data = useLive(bridge, 'board', (b) => b.board())
  // Waiting times count up while the board is open
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  const titles = useMemo(() => new Map((data?.cards ?? []).map((c) => [c.session.id, c.session.title])), [data])
  if (!data) return <div className="h-board-cols" />
  const hooks = status?.hooks ?? data.hooks
  const missing = TOOLS.filter((t) => hooks[t] === 'off')
  const anyOn = TOOLS.some((t) => hooks[t] === 'on')
  const open = (c: Card) => store.open(sessionsPath({ id: c.session.id }))
  // The keys are explained once, on the first card, not read out on every one
  const firstCard = COLUMNS.flatMap((col) => data.cards.filter((c) => c.column === col.id))[0]
  // j and k (or the arrows) move through every card, column by column
  return (
    <>
      {/* Once folders are chosen: one thing to set up at a time */}
      {!anyOn && missing.length > 0 && Object.keys(status?.folders ?? {}).length > 0 && (
        <p className="h-sessions-note">
          <Icon name="info" size={14} />
          <span>Turn on hooks so the board knows the moment an agent waits on you. Without them it goes by what the agents have written so far.</span>
          <Button onClick={onSetup}>Turn on hooks</Button>
        </p>
      )}
      <p className="h-visually-hidden" id="h-sessions-board-help">
        J and K move between sessions. Enter opens one.
      </p>
      <div className="h-board-cols">
        {COLUMNS.map((col) => {
          const cards = data.cards.filter((c) => c.column === col.id)
          return (
            <section key={col.id} className={`h-board-col h-sessions-col is-${col.id}`} aria-label={col.name}>
              <header className="h-board-col-head">
                <h2>{col.name}</h2>
                <span className="h-board-count">{cards.length}</span>
              </header>
              {cards.length ? (
                <ul className="h-board-cards">
                  {cards.map((c) => (
                    <li key={c.session.id}>
                      <SessionCard card={c} first={c === firstCard} clash={collisionText(c.session.id, data.collisions, titles)} onOpen={() => open(c)} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="h-board-empty">{EMPTY[col.id]}</p>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}

const EMPTY: Record<Card['column'], string> = {
  needs: 'Nothing is waiting on you',
  working: 'No agent is working',
  review: 'Nothing to review',
  done: 'Nothing finished today',
}

/** j and k (or the arrows) move through every card, column by column */
function moveFocus(e: KeyboardEvent<HTMLButtonElement>) {
  const down = e.key === 'j' || e.key === 'ArrowDown'
  const up = e.key === 'k' || e.key === 'ArrowUp'
  if ((!down && !up) || e.metaKey || e.ctrlKey || e.altKey) return
  const all = [...(e.currentTarget.closest('.h-board-cols')?.querySelectorAll<HTMLElement>('[data-card]') ?? [])]
  const next = all[all.indexOf(e.currentTarget) + (down ? 1 : -1)]
  e.preventDefault()
  next?.focus()
}

function SessionCard({ card, first, clash, onOpen }: { card: Card; first: boolean; clash: string | null; onOpen(): void }) {
  const s = card.session
  const reason = card.waiting !== undefined ? `${card.reason} for ${ago(card.waiting)}` : card.reason
  return (
    <button type="button" className="h-board-card h-sessions-card" data-card={s.id} aria-describedby={first ? 'h-sessions-board-help' : undefined} onClick={onOpen} onKeyDown={moveFocus}>
      <span className="h-board-card-title">{s.title}</span>
      <span className="h-board-card-meta">
        {toolName(s)}
        {s.cwd ? ` in ${lastPart(s.cwd)}` : ''}
        {s.branch ? ` on ${s.branch}` : ''}
      </span>
      <span className={`h-sessions-reason is-${card.column}`}>{reason}</span>
      {clash && (
        <span className="h-sessions-clash">
          <Icon name="alert" size={13} />
          <span>{clash}</span>
        </span>
      )}
    </button>
  )
}

// -- All sessions ------------------------------------------------------------------------

const PAGE = 100

function AllSessions({ bridge, home }: { bridge: SessionsBridge; home: string }) {
  const store = useStore()
  const id = useId()
  const [query, setQuery] = useState('')
  const [tool, setTool] = useState<Tool | 'all'>('all')
  const [limit, setLimit] = useState(PAGE)
  const q = query.trim()
  const list = useLive(bridge, `list:${tool}:${limit}:${q}`, (b) => b.list({ query: q || undefined, tool: tool === 'all' ? undefined : tool, limit }))
  const [shown, setShown] = useState<SessionSummary[]>([])
  // The last answer stays up while the next one comes, so typing never blanks the list
  if (list && list !== shown) setShown(list)
  const rows = list ?? shown
  return (
    <div className="h-sessions-all">
      <div className="h-sessions-filters">
        <label className="h-visually-hidden" htmlFor={id}>
          Search sessions
        </label>
        <span className="h-board-filter h-sessions-search">
          <Icon name="search" size={14} />
          <input
            id={id}
            className="h-input"
            type="search"
            placeholder="Search what was asked, said and run"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(PAGE)
            }}
          />
        </span>
        <Segmented
          label="Tool"
          value={tool}
          options={[{ value: 'all', label: 'All' }, ...LIST_TOOLS.map((t) => ({ value: t, label: TOOL_NAMES[t] }))]}
          onChange={(t) => {
            setTool(t)
            setLimit(PAGE)
          }}
        />
      </div>
      {rows.length === 0 && list ? (
        <p className="h-sessions-empty">{q ? 'No session mentions that.' : 'No sessions yet. They show up here once an agent has worked in a folder Hatch reads.'}</p>
      ) : (
        <ul className="h-sessions-list" aria-label="Sessions">
          {rows.map((s) => (
            <li key={s.id}>
              <SessionRow s={s} home={home} onOpen={() => store.open(sessionsPath({ id: s.id }))} />
            </li>
          ))}
        </ul>
      )}
      {rows.length >= limit && (
        <Button className="h-sessions-more" onClick={() => setLimit(limit + PAGE)}>
          Show more
        </Button>
      )}
    </div>
  )
}

function SessionRow({ s, home, onOpen }: { s: SessionSummary; home: string; onOpen(): void }) {
  const added = s.files.reduce((n, f) => n + f.added, 0)
  const removed = s.files.reduce((n, f) => n + f.removed, 0)
  return (
    <button type="button" className="h-sessions-row" onClick={onOpen}>
      <span className="h-sessions-row-title">{s.title}</span>
      <span className="h-sessions-row-meta">
        <span>{toolName(s)}</span>
        {s.cwd && <span>{tilde(s.cwd, home)}</span>}
        <span>{relativeTime(s.updated)}</span>
        {s.files.length > 0 && (
          <span>
            {s.files.length} {s.files.length === 1 ? 'file' : 'files'} <span className="h-sessions-added">+{added}</span> <span className="h-sessions-removed">−{removed}</span>
          </span>
        )}
      </span>
    </button>
  )
}

// -- One session --------------------------------------------------------------------------

type Block = { kind: 'turn'; turn: Exclude<Turn, { kind: 'step' }>; key: string } | { kind: 'steps'; steps: Extract<Turn, { kind: 'step' }>[]; key: string }

/** Steps in a row fold into one line */
function blocks(turns: Turn[]): Block[] {
  const out: Block[] = []
  turns.forEach((t, i) => {
    const prev = out[out.length - 1]
    if (t.kind === 'step') {
      if (prev?.kind === 'steps') prev.steps.push(t)
      else out.push({ kind: 'steps', steps: [t], key: `s${i}` })
    } else out.push({ kind: 'turn', turn: t, key: `t${i}` })
  })
  return out
}

/** "Ran 3 commands, edited 2 files" */
function stepsSummary(steps: { title: string }[]): string {
  let ran = 0
  let edited = 0
  let read = 0
  for (const s of steps) {
    if (s.title.startsWith('Ran ')) ran++
    else if (s.title.startsWith('Edited ') || s.title.startsWith('Wrote ')) edited++
    else if (s.title.startsWith('Read ')) read++
  }
  const other = steps.length - ran - edited - read
  const parts = [
    ran && `ran ${ran} ${ran === 1 ? 'command' : 'commands'}`,
    edited && `edited ${edited} ${edited === 1 ? 'file' : 'files'}`,
    read && `read ${read} ${read === 1 ? 'file' : 'files'}`,
    other && `${other} other ${other === 1 ? 'step' : 'steps'}`,
  ].filter(Boolean) as string[]
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const SHOWN = 120

function SessionPage({ bridge, id, home }: { bridge: SessionsBridge; id: string; home: string }) {
  const store = useStore()
  const detail = useLive(bridge, `get:${id}`, (b) => b.get(id))
  const [more, setMore] = useState(0)
  const [forgetting, setForgetting] = useState(false)
  const all = useMemo(() => (detail ? blocks(detail.session.turns) : []), [detail])
  if (detail === undefined) return <div className="h-sessions h-session" />
  if (detail === null)
    return (
      <div className="h-sessions h-session">
        <div className="h-session-head">
          <h1>This session isn’t here anymore</h1>
          <p className="h-session-meta">Its tool may have deleted it, or Hatch was asked to forget it.</p>
          <div className="h-row-actions">
            <Button onClick={() => store.open(sessionsPath({ tab: 'all' }))}>All sessions</Button>
          </div>
        </div>
      </div>
    )
  const s = detail.session
  const start = Math.max(0, all.length - SHOWN - more)
  const forget = async () => {
    await bridge.forget(id)
    store.open(sessionsPath({ tab: 'all' }), { push: false })
  }
  const copy = (text: string, message: string) =>
    void navigator.clipboard.writeText(text).then(
      () => store.notify(message),
      () => store.notify('That could not be copied.', 'warning'),
    )
  return (
    <div className="h-sessions h-session">
      <div className="h-session-head">
        <h1>{s.title}</h1>
        <p className="h-session-meta">
          <span>{toolName(s)}</span>
          {s.cwd && <span>{tilde(s.cwd, home)}</span>}
          {s.branch && <span>on {s.branch}</span>}
          {s.model && <span>{s.model}</span>}
          <span>Started {relativeTime(s.started)}</span>
          {s.usage?.costUsd !== undefined && <span>${s.usage.costUsd.toFixed(2)}</span>}
        </p>
        <div className="h-row-actions">
          <Button icon="command" tooltip={detail.resume} onClick={() => copy(detail.resume, 'Resume command copied. Paste it in a terminal.')}>
            Copy resume command
          </Button>
          <Button icon="copy" tooltip="A brief for the next agent: what was asked, done and left open" onClick={() => copy(detail.handoff, 'Hand-off copied. Paste it into the next session.')}>
            Copy hand-off
          </Button>
          <ContinueIn detail={detail} />
          {detail.story && (
            <Button
              icon="copy"
              tooltip="For whoever reviews this branch: what its sessions were asked, decided, corrected and checked"
              onClick={() => copy(detail.story!, 'Review notes copied. Paste them into the pull request.')}
            >
              Copy review notes
            </Button>
          )}
          <MenuButton label="Session actions" items={() => [{ label: 'Forget this session', icon: 'trash', danger: true, onSelect: () => setForgetting(true) }]} />
        </div>
        {s.redacted > 0 && (
          <p className="h-sessions-note">
            <Icon name="lock" size={14} />
            <span>
              Hatch left {s.redacted} {s.redacted === 1 ? 'secret' : 'secrets'} out of its copy of this session.
            </span>
          </p>
        )}
      </div>
      <div className="h-session-body">
        <section className="h-session-timeline" aria-label="What happened">
          {start > 0 && (
            <Button className="h-sessions-more" onClick={() => setMore(more + SHOWN)}>
              Show earlier
            </Button>
          )}
          {all.slice(start).map((b) => (b.kind === 'steps' ? <StepsBlock key={b.key} steps={b.steps} /> : <TurnBlock key={b.key} turn={b.turn} />))}
          {s.limit && <p className="h-session-stopped">It stopped here at {TOOL_NAMES[s.tool]}'s usage limit</p>}
        </section>
        <aside className="h-session-side">
          {s.files.length > 0 && <FilesChanged detail={detail} home={home} />}
          {detail.children.length > 0 && (
            <section aria-labelledby="h-session-children">
              <h2 id="h-session-children" className="h-settings-section">
                Helpers it started
              </h2>
              <ul className="h-sessions-list">
                {detail.children.map((c) => (
                  <li key={c.id}>
                    <SessionRow s={c} home={home} onOpen={() => store.open(sessionsPath({ id: c.id }))} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
      <Confirm
        open={forgetting}
        title="Forget this session?"
        body="Hatch deletes its copy and won’t read this session again. The tool’s own files stay as they are."
        action="Forget"
        onResult={(ok) => {
          setForgetting(false)
          if (!ok) return
          void forget()
        }}
      />
    </div>
  )
}

/**
 * Another coding agent, opened in the session's worktree with its hand-off
 * waiting in the message box, for when this one ran out of usage or the
 * person wants a different tool. Nothing is sent until they press send.
 */
function ContinueIn({ detail }: { detail: SessionDetail }) {
  const store = useStore()
  const [at, setAt] = useState<HTMLElement | null>(null)
  const s = detail.session
  // Only agents: a chat can't see the code. The session's own tool stays, for a fresh session after a limit resets
  const agents = menuAssistants(store).filter((a) => a.kind === 'agent')
  if (!agents.length || !s.turns.some((t) => t.kind === 'user')) return null
  const root = detail.root ?? undefined
  const folder = detail.folder ?? root
  return (
    <>
      <Button icon="send" aria-haspopup="menu" aria-expanded={!!at} tooltip="Open another agent here with the hand-off waiting" onClick={(e) => setAt(at ? null : e.currentTarget)}>
        Continue in
      </Button>
      {at && (
        <Menu
          anchor={at}
          label="Continue in"
          items={agents.map((a) => ({
            label: a.label,
            icon: 'command' as const,
            onSelect: () => openAgentWith(store, a, (fits) => continuePrompt(s, root, fits), a.folder ? folder : undefined),
          }))}
          onClose={() => setAt(null)}
        />
      )}
    </>
  )
}

function FilesChanged({ detail, home }: { detail: SessionDetail; home: string }) {
  const root = detail.root
  const name = (p: string) => (root && p.startsWith(root + '/') ? p.slice(root.length + 1) : tilde(p, home))
  return (
    <section aria-labelledby="h-session-files">
      <h2 id="h-session-files" className="h-settings-section">
        Files changed
      </h2>
      <ul className="h-session-files">
        {detail.session.files.map((f) => (
          <li key={f.path}>
            <span className="h-session-file" data-tip-cut>
              {name(f.path)}
            </span>
            <span className="h-sessions-added">+{f.added}</span>
            <span className="h-sessions-removed">−{f.removed}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function TurnBlock({ turn }: { turn: Exclude<Turn, { kind: 'step' }> }) {
  if (turn.kind === 'user')
    return (
      <div className="h-chat-user h-session-user">
        <p>
          <span className="h-visually-hidden">You said: </span>
          {turn.text}
        </p>
      </div>
    )
  if (turn.kind === 'interrupt') return <p className="h-session-stopped">You stopped it here</p>
  return (
    <div className="h-session-agent">
      <p className="h-visually-hidden">The agent said:</p>
      <Markdown text={turn.text} />
    </div>
  )
}

function StepsBlock({ steps }: { steps: Extract<Turn, { kind: 'step' }>[] }) {
  const [open, setOpen] = useState(false)
  const failed = steps.filter((s) => s.status === 'error').length
  const summary = `${stepsSummary(steps)}${failed ? `. ${failed} did not work` : ''}`
  return (
    <Disclosure className="h-chat-steps h-session-steps" icon={<Icon name={failed ? 'alert' : 'list'} size={13} />} summary={summary} open={open} onToggle={() => setOpen(!open)}>
      {steps.map((s) => (
        <div key={s.id} className="h-chat-tool h-session-step" data-status={s.status === 'error' ? 'failed' : 'done'}>
          <Icon name={s.status === 'error' ? 'alert' : s.command ? 'command' : s.file ? 'file' : 'check'} size={13} />
          <span className="h-chat-tool-label">{s.title}</span>
        </div>
      ))}
    </Disclosure>
  )
}
