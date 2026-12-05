import { basename, type NoteMeta } from '@hatch/vault'
import { type DragEvent, type KeyboardEvent, useEffect, useId, useMemo, useState } from 'react'
import { readSiteConfig } from '@hatch/publish'
import { STAGES } from '../careers.ts'
import { pastRetention } from '../retention.ts'
import { isCandidate } from '../candidate.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { MenuButton } from './ui.tsx'
import { Select } from './Select.tsx'

/**
 * A board over a folder of notes: one column per value of a property (like
 * `stage` or `status`), one card per note. Moving a card changes that
 * property in the note's frontmatter, so the board is only a view and the
 * notes stay the source of truth. Board settings live in .hatch/boards.json.
 */

const CONFIG = '.hatch/boards.json'

interface BoardConfig {
  property?: string
  columns?: string[]
  /** Hiring boards: stages that end a candidate's process. Moving there records the date in `closed`. */
  closing?: string[]
}

/** The stages that end a candidate's process, unless the board says otherwise */
const CLOSING_STAGES = ['Hired', 'Rejected']

const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')
const unlink = (s: string) =>
  s
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')
    .pop()!

/** Read boards.json. A file that exists but can't be read comes back as null, and is never saved over. */
async function readConfigs(read: () => Promise<string>): Promise<Record<string, BoardConfig> | null> {
  let text: string
  try {
    text = await read()
  } catch {
    return {}
  }
  try {
    const raw = JSON.parse(text) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const out: Record<string, BoardConfig> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue
      const c = v as Record<string, unknown>
      out[k] = {
        ...c,
        property: typeof c.property === 'string' && c.property && !/[\r\n:]/.test(c.property) ? c.property : undefined,
        columns: Array.isArray(c.columns) ? c.columns.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 50) : undefined,
        closing: Array.isArray(c.closing) ? c.closing.filter((x): x is string => typeof x === 'string').slice(0, 50) : undefined,
      }
    }
    return out
  } catch {
    return null
  }
}

/** Cards a column shows before "Show more" */
const PAGE = 50

export function BoardView({ folder }: { folder: string }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  useAppState((s) => s.indexVersion)
  const [configs, setConfigs] = useState<Record<string, BoardConfig> | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [filter, setFilter] = useState('')
  // Cards shown per column. A job can get hundreds of applicants, so a column shows a page at a time
  const [pages, setPages] = useState<Record<string, number>>({})
  const [adding, setAdding] = useState(false)
  const [newCol, setNewCol] = useState('')
  const [over, setOver] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const ids = { filter: useId(), group: useId(), add: useId() }

  useEffect(() => {
    void readConfigs(() => vault.fs.readText(CONFIG)).then((c) => {
      setUnreadable(c === null)
      setConfigs(c ?? {})
    })
  }, [vault])
  // Hiring boards: the careers site's retention rule, to list who is past it
  const [retention, setRetention] = useState(0)
  const hiringFolder = /^candidates(\/|$)/i.test(folder)
  // Read again when Settings closes: the rule is picked there
  const settingsOpen = useAppState((s) => s.settingsOpen)
  useEffect(() => {
    if (!hiringFolder || settingsOpen) return
    let live = true
    void readSiteConfig(vault).then((c) => live && setRetention(c?.kind === 'careers' ? (c.retention ?? 0) : 0))
    return () => {
      live = false
    }
  }, [vault, hiringFolder, settingsOpen])

  const notes = vault.allNotes().filter((n) => n.path.startsWith(`${folder}/`))
  const props = useMemo(() => {
    const seen = new Map<string, number>()
    for (const n of notes)
      for (const [k, v] of Object.entries(n.frontmatter))
        if (typeof v === 'string' && v.length < 60 && !/^(title|icon|cover|cover_y|created|date|applied|email|phone|tags|aliases)$/i.test(k)) seen.set(k, (seen.get(k) ?? 0) + 1)
    return [...seen].sort((a, b) => b[1] - a[1]).map(([k]) => k)
  }, [notes])

  if (!configs) return <div className="h-board" aria-busy="true" />
  const config = configs[folder] ?? {}
  const property = config.property ?? (props.includes('stage') ? 'stage' : props.includes('status') ? 'status' : (props[0] ?? 'stage'))
  const isHiring = hiringFolder
  const past = isHiring ? pastRetention(notes, retention) : []
  const present = [...new Set(notes.map((n) => str(n.frontmatter[property])).filter(Boolean))]
  const base = config.columns ?? (property === 'stage' && isHiring ? STAGES : present.length ? present : ['To do', 'Doing', 'Done'])
  const columns = [...base, ...present.filter((p) => !base.some((b) => b.toLowerCase() === p.toLowerCase()))]
  const colOf = (n: NoteMeta) => {
    const v = str(n.frontmatter[property])
    return columns.find((c) => c.toLowerCase() === v.toLowerCase()) ?? ''
  }
  const q = filter.trim().toLowerCase()
  const shown = q ? notes.filter((n) => n.title.toLowerCase().includes(q) || Object.values(n.frontmatter).some((v) => str(v).toLowerCase().includes(q))) : notes
  const unsorted = shown.filter((n) => !colOf(n))

  const save = async (patch: BoardConfig) => {
    // Read again first, so another device's boards (synced since) aren't lost
    const latest = await readConfigs(() => vault.fs.readText(CONFIG))
    if (latest === null) {
      setUnreadable(true)
      setStatus('Board settings can’t be saved: .hatch/boards.json isn’t valid JSON.')
      return
    }
    const next = { ...latest, [folder]: { ...latest[folder], ...config, ...patch } }
    setConfigs(next)
    await vault.fs.mkdir('.hatch').catch(() => {})
    await vault.fs.writeText(CONFIG, JSON.stringify(next, null, 2) + '\n')
  }
  const closing = (config.closing ?? CLOSING_STAGES).map((c) => c.toLowerCase())
  const move = async (n: NoteMeta, col: string, refocus = false) => {
    if (colOf(n) === col) return
    await store.setNoteProperty(n.path, property, col)
    // Hiring: note when a candidate's process ended (retention counts from it), and clear it if it starts again
    if (isHiring && property === 'stage') {
      const done = closing.includes(col.toLowerCase())
      if (done) await store.setNoteProperty(n.path, 'closed', new Date().toISOString().slice(0, 10))
      else if (n.frontmatter.closed !== undefined) await store.setNoteProperty(n.path, 'closed', undefined)
    }
    setStatus(`Moved ${n.title} to ${col}`)
    if (refocus) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(n.path)}"]`)?.focus())
  }
  const step = (n: NoteMeta, dir: -1 | 1) => {
    const i = columns.indexOf(colOf(n))
    const to = columns[i + dir]
    if (to) void move(n, to, true)
  }
  const newCard = async (col: string) => {
    const path = vault.freePath(`${folder}/Untitled.md`)
    await vault.write(path, `---\n${property}: ${JSON.stringify(col)}\n---\n# Untitled\n`)
    store.set({ tree: vault.tree() })
    store.open(path)
  }

  const meta = (n: NoteMeta) => {
    const fm = n.frontmatter
    const role = str(fm.role) || str(fm.project)
    const when = str(fm.applied) || str(fm.due) || str(fm.date)
    const sub = n.path
      .slice(folder.length + 1)
      .split('/')
      .slice(0, -1)
      .join(' / ')
    return [role ? unlink(role) : sub, when].filter(Boolean)
  }

  const card = (n: NoteMeta) => (
    <li key={n.path} className="h-board-card-wrap">
      <div
        className="h-board-card"
        data-card={n.path}
        draggable
        tabIndex={0}
        role="button"
        aria-roledescription="card"
        aria-label={`${n.title}. ${colOf(n) || 'No ' + property}. ${meta(n).join(', ')}`}
        aria-describedby={`${ids.group}-help`}
        onDragStart={(e: DragEvent) => {
          e.dataTransfer.setData('text/x-hatch-card', n.path)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onClick={() => store.open(n.path)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            store.open(n.path)
          } else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
            e.preventDefault()
            step(n, e.key === 'ArrowRight' ? 1 : -1)
          }
        }}
      >
        <span className="h-board-card-title">{n.title}</span>
        {meta(n).length > 0 && <span className="h-board-card-meta">{meta(n).join(' · ')}</span>}
      </div>
      <MenuButton
        label={`Move ${n.title}`}
        tooltip="Move to"
        className="h-icon-btn h-board-card-menu"
        items={() => [
          ...columns.filter((c) => c !== colOf(n)).map((c) => ({ label: `Move to ${c}`, onSelect: () => void move(n, c, true) })),
          ...(isCandidate(n) && store.state.features.publish
            ? [
                'separator' as const,
                { label: 'Email candidate', icon: 'mail' as const, onSelect: () => store.set({ emailCandidate: n.path }) },
                { label: 'Delete candidate', icon: 'trash' as const, danger: true, onSelect: () => store.set({ deleteCandidates: [n.path] }) },
              ]
            : []),
        ]}
      />
    </li>
  )

  const column = (col: string, items: NoteMeta[], label = col) => (
    <section
      key={col || '_none'}
      className={`h-board-col${over === col ? ' is-over' : ''}`}
      aria-label={`${label}, ${items.length}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('text/x-hatch-card') || !col) return
        e.preventDefault()
        setOver(col)
      }}
      onDragLeave={() => setOver((o) => (o === col ? null : o))}
      onDrop={(e) => {
        setOver(null)
        const path = e.dataTransfer.getData('text/x-hatch-card')
        const n = notes.find((x) => x.path === path)
        if (n && col) void move(n, col)
      }}
    >
      <header className="h-board-col-head">
        <h2>{label}</h2>
        <span className="h-board-count">{items.length}</span>
        {col && (
          <button type="button" className="h-icon-btn h-board-add" aria-label={`New card in ${col}`} data-tip="New card" onClick={() => void newCard(col)}>
            <Icon name="plus" size={14} />
          </button>
        )}
      </header>
      <ul className="h-board-cards">{items.slice(0, (pages[col] ?? 1) * PAGE).map(card)}</ul>
      {items.length > (pages[col] ?? 1) * PAGE && (
        <button type="button" className="h-btn sm h-board-more" onClick={() => setPages((p) => ({ ...p, [col]: (p[col] ?? 1) + 1 }))}>
          Show {Math.min(PAGE, items.length - (pages[col] ?? 1) * PAGE)} more
        </button>
      )}
      {!items.length && <p className="h-board-empty">{col ? 'Drop cards here' : ''}</p>}
    </section>
  )

  return (
    <div className="h-board">
      <div className="h-board-bar">
        <div className="h-board-title">
          <Icon name="list" size={16} />
          <h1>{basename(folder)}</h1>
          <span className="h-board-total">
            {notes.length} {notes.length === 1 ? 'card' : 'cards'}
          </span>
        </div>
        <div className="h-board-tools">
          <label className="h-visually-hidden" htmlFor={ids.filter}>
            Filter cards
          </label>
          <span className="h-board-filter">
            <Icon name="search" size={14} />
            <input id={ids.filter} className="h-input" type="search" placeholder="Filter cards" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </span>
          <label className="h-board-group" htmlFor={ids.group}>
            <span>Group by</span>
            <Select
              id={ids.group}
              value={property}
              options={[...new Set([property, ...props])].map((p) => ({ value: p, label: p }))}
              onChange={(p) => void save({ property: p, columns: undefined })}
            />
          </label>
          {adding ? (
            <form
              className="h-board-newcol"
              onSubmit={(e) => {
                e.preventDefault()
                const name = newCol.trim()
                if (name && !columns.includes(name)) void save({ columns: [...columns, name] })
                setNewCol('')
                setAdding(false)
              }}
            >
              <label className="h-visually-hidden" htmlFor={ids.add}>
                Column name
              </label>
              <input
                id={ids.add}
                className="h-input"
                autoFocus
                value={newCol}
                placeholder="Column name"
                onChange={(e) => setNewCol(e.target.value)}
                onBlur={() => !newCol && setAdding(false)}
                onKeyDown={(e) => e.key === 'Escape' && setAdding(false)}
              />
            </form>
          ) : (
            <button type="button" className="h-btn" onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} /> Column
            </button>
          )}
        </div>
      </div>
      {past.length > 0 && (
        <div className="h-notice warning h-board-retention">
          <p>
            <Icon name="alert" size={16} />
            <span>
              <strong>
                {past.length === 1 ? '1 candidate is' : `${past.length} candidates are`} past your {retention} month rule.
              </strong>{' '}
              {past
                .slice(0, 3)
                .map((n) => n.title)
                .join(', ')}
              {past.length > 3 ? ` and ${past.length - 3} more` : ''}. Nothing is deleted until you say so.
            </span>
          </p>
          <div className="h-row-actions">
            <button type="button" className="h-btn danger-text" onClick={() => store.set({ deleteCandidates: past.map((n) => n.path) })}>
              {past.length === 1 ? 'Delete candidate' : `Delete ${past.length} candidates`}
            </button>
          </div>
        </div>
      )}
      {unreadable && (
        <p className="h-board-warning" role="alert">
          <Icon name="alert" size={14} /> .hatch/boards.json can’t be read, so board settings won’t be saved until it’s fixed.
        </p>
      )}
      <p className="h-visually-hidden" id={`${ids.group}-help`}>
        Press Enter to open. Alt and the arrow keys move a card to the next column.
      </p>
      <div className="h-board-cols">
        {columns.map((c) =>
          column(
            c,
            shown.filter((n) => colOf(n) === c),
          ),
        )}
        {unsorted.length > 0 && column('', unsorted, `No ${property}`)}
      </div>
      <p className="h-visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  )
}
