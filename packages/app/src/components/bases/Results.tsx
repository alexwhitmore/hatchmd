import { BaseFile, BaseLink, type BaseDoc, displayName, EvalError, type Result, type Row, SUMMARIES, summarize, toText, type Value } from '@hatch/bases'
import type { FrontmatterValue } from '@hatch/markdown'
import { basename, type Vault } from '@hatch/vault'
import { isImeKey } from '@hatch/ui-dom'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../../store.ts'
import { columnMenu, usePinnedColumns } from '../BasesColumns.ts'
import { useDraft } from '../../hooks.ts'
import { valueText } from '../../valueText.ts'
import { Icon } from '../Icon.tsx'
import { MovePicker } from '../MovePicker.tsx'
import { noteRowActions } from '../Peek.tsx'
import { useAssetUrl } from '../../assets.ts'
import { Menu, type MenuEntry } from '../ui.tsx'
import { NewRow, type ResultsProps, ValueView, editable, useOpen } from './cells.tsx'
import { Board } from './Board.tsx'
import { Calendar } from './Calendar.tsx'
import { Chart } from './Chart.tsx'

/** What a collection view shows: the table, cards and list, and the cells in them. Part of BasesView.tsx. */

const PAGE = 200
/** The results, with a menu on each note: right-click, or the menu key on its name */
export function Results(props: ResultsProps) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className="h-base-results-wrap">
      <ResultsBody {...props} />
      <RowMenu host={ref} />
    </div>
  )
}

function ResultsBody(props: ResultsProps) {
  const { result } = props
  const [shown, setShown] = useState(PAGE)
  if (!result.rows.length) {
    return (
      <div className="h-base-empty">
        <Icon name="filter" size={20} />
        <p>Nothing matches this view.</p>
        <button type="button" className="h-btn" onClick={() => props.onNew()}>
          <Icon name="plus" size={14} /> New note
        </button>
      </div>
    )
  }
  const more = result.rows.length > shown
  if (result.view.type === 'calendar')
    return (
      <div className="h-base-results">
        <Calendar {...props} />
      </div>
    )
  if (result.view.type === 'board' || result.view.type === 'chart') return <div className="h-base-results">{result.view.type === 'board' ? <Board {...props} /> : <Chart {...props} />}</div>
  const body = (rows: Row[]) => (result.view.type === 'cards' ? <Cards {...props} rows={rows} /> : result.view.type === 'list' ? <List {...props} rows={rows} /> : <Table {...props} rows={rows} />)
  let content: ReactNode
  if (result.groups) {
    let left = shown
    content = result.groups.map((g) => {
      if (left <= 0) return null
      const rows = g.rows.slice(0, left)
      left -= rows.length
      return (
        <section key={g.label} className="h-base-group" aria-label={g.label || 'Empty'}>
          <h2>
            {g.label || <span className="h-base-none">Empty</span>} <span className="h-base-gcount">{g.rows.length}</span>
          </h2>
          {body(rows)}
        </section>
      )
    })
  } else content = body(result.rows.slice(0, shown))
  return (
    <div className="h-base-results">
      {content}
      {!result.groups && !more && <NewRow onNew={() => props.onNew()} />}
      {more && (
        <button type="button" className="h-btn h-base-more" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, result.rows.length - shown)} more
        </button>
      )}
    </div>
  )
}

/**
 * The same actions as a note's ⋯ menu, on a note in a collection: right-click it, or press the menu
 * key (Shift+F10) on its name.
 */
function RowMenu({ host }: { host: React.RefObject<HTMLDivElement | null> }) {
  const store = useStore()
  const open = useOpen()
  const [at, setAt] = useState<{ path: string; el: HTMLElement } | null>(null)
  const [moving, setMoving] = useState<string | null>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    const find = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-path]') : null)
    const menu = (e: MouseEvent) => {
      const row = find(e.target)
      const path = row?.dataset.path
      if (!row || !path?.endsWith('.md')) return
      e.preventDefault()
      setAt({ path, el: row })
    }
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return
      const row = find(e.target)
      const path = row?.dataset.path
      if (!row || !path?.endsWith('.md')) return
      e.preventDefault()
      setAt({ path, el: row })
    }
    el.addEventListener('contextmenu', menu)
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('contextmenu', menu)
      el.removeEventListener('keydown', key)
    }
  }, [host])
  return (
    <>
      {at && (
        <Menu
          anchor={at.el}
          label={`Actions for ${basename(at.path).replace(/\.md$/, '')}`}
          onClose={() => setAt(null)}
          items={[
            { label: 'Open beside', icon: 'panel', onSelect: () => open(at.path) },
            { label: 'Open as page', icon: 'file', onSelect: () => open(at.path, { metaKey: true, ctrlKey: true }) },
            'separator',
            ...noteRowActions(store, at.path, setMoving),
          ]}
        />
      )}
      <MovePicker path={moving} onClose={() => setMoving(null)} />
    </>
  )
}

/** A plain number: no leading zeros (a zip code like 01234 stays text) */
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/

function editText(before: unknown): string {
  if (before === undefined || before === null) return ''
  return valueText(before)
}

/** Turn what was typed into a property value, keeping each value's kind where it's unchanged */
function parseTyped(text: string, before: unknown): FrontmatterValue {
  const t = text.trim()
  if (Array.isArray(before)) {
    if (!t) return []
    const old = new Map(before.map((x) => [valueText(x), x as FrontmatterValue]))
    return t
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (old.has(s) ? old.get(s)! : s))
  }
  if (!t) return null
  if (typeof before === 'string') return t
  if (NUMBER.test(t)) return Number(t)
  return t
}

/** Shows the new state at once, before the note is saved and read back */
function CheckCell({ checked, label, onChange }: { checked: boolean; label: string; onChange(v: boolean): void }) {
  const [shown, setShown] = useDraft(checked)
  return (
    <input
      type="checkbox"
      className="h-checkbox h-base-check"
      checked={shown}
      aria-label={label}
      onChange={(e) => {
        setShown(e.target.checked)
        onChange(e.target.checked)
      }}
    />
  )
}

/** A note property: the value (links stay clickable) and an edit button beside it */
function EditableCell({ row, id, label, onAnnounce }: { row: Row; id: string; label: string; onAnnounce(s: string): void }) {
  const store = useStore()
  const [editing, setEditing] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const key = id.slice(5)
  const before = row.file.props?.[key]
  const value = row.get(id)
  const name = `${label} for ${row.file.basename}`
  const done = () => {
    setEditing(false)
    requestAnimationFrame(() => button.current?.focus())
  }
  const commit = async (text: string) => {
    done()
    if (editText(before) === text.trim()) return
    if (await store.setNoteProperty(row.file.path, key, parseTyped(text, before))) onAnnounce(`Saved ${label} for ${row.file.basename}`)
  }
  if (typeof before === 'boolean') return <CheckCell checked={before} label={name} onChange={(v) => void store.setNoteProperty(row.file.path, key, v)} />
  if (!editable(before)) {
    return (
      <span className="h-base-cell" data-tip="Open the note to edit this">
        <ValueView v={value} />
      </span>
    )
  }
  if (editing) {
    return (
      <input
        className="h-base-cell-input"
        defaultValue={editText(before)}
        autoFocus
        aria-label={name}
        onBlur={(e) => void commit(e.target.value)}
        onKeyDown={(e) => {
          if (isImeKey(e)) return
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.preventDefault()
            done()
          }
        }}
      />
    )
  }
  const shown = toText(value instanceof EvalError ? null : value)
  return (
    <span className="h-base-cell" onClick={(e) => (e.target as HTMLElement).closest('button, a') || setEditing(true)}>
      <ValueView v={value} />
      <button type="button" ref={button} className="h-icon-btn sm nested h-base-edit" aria-label={`Edit ${name}${shown ? `: ${shown}` : ', empty'}`} data-tip="Edit" onClick={() => setEditing(true)}>
        <Icon name="edit" size={12} />
      </button>
    </span>
  )
}

function Cell({ row, id, label, onAnnounce }: { row: Row; id: string; label: string; onAnnounce(s: string): void }) {
  const open = useOpen()
  if (id === 'file.name' || id === 'file.basename') {
    const name = row.file.ext === 'md' || id === 'file.basename' ? row.file.basename : row.file.name
    // A daily note named 2026-12-05 stays on one line, not broken at its dashes
    const day = /^\d{4}-\d{2}-\d{2}\b/.test(name)
    return (
      <button type="button" className="h-base-name" data-path={row.file.path} onClick={(e) => open(row.file.path, e)}>
        {day ? <span className="h-base-date">{name}</span> : name}
      </button>
    )
  }
  if (id.startsWith('note.') && row.file.props) return <EditableCell row={row} id={id} label={label} onAnnounce={onAnnounce} />
  return <ValueView v={row.get(id)} />
}

function Table({ doc, result, rows, onPatchView, onAnnounce }: ResultsProps & { rows: Row[] }) {
  const { view, columns } = result
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null)
  const [head, setHead] = useState<{ id: string; el: HTMLElement } | null>(null)
  const { box, table, scrolled, onScroll, pinCell } = usePinnedColumns(view.pinned, columns, rows)
  const headItems = (id: string) => columnMenu({ doc, view, columns, id, onPatchView, onAnnounce })
  const summaries = view.summaries
  const hasSummary = Object.keys(summaries).length > 0
  // Worked out once per result, not on every render of every group
  const sums = useMemo(
    () =>
      new Map(
        Object.entries(summaries).map(([c, k]) => [
          c,
          summarize(
            k,
            result.rows.map((r) => {
              const v = r.get(c)
              return v instanceof EvalError ? null : v
            }),
          ),
        ]),
      ),
    [result, summaries],
  )
  return (
    <div ref={box} className={scrolled ? 'h-base-scroll h-base-scrolled' : 'h-base-scroll'} onScroll={onScroll}>
      <table ref={table} className="h-base-table">
        <thead>
          <tr>
            {columns.map((c, i) => {
              const s = view.sort.find((x) => x.property === c)
              return (
                <th key={c} scope="col" aria-sort={s ? (s.direction === 'ASC' ? 'ascending' : 'descending') : undefined} {...pinCell(i)}>
                  <button type="button" className="h-base-th" aria-haspopup="menu" aria-expanded={head?.id === c} onClick={(e) => setHead({ id: c, el: e.currentTarget })}>
                    {displayName(doc, c)}
                    {s && <Icon name={s.direction === 'ASC' ? 'back' : 'forward'} size={12} className="h-base-rot" />}
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.file.path}>
              {columns.map((c, i) =>
                i === 0 ? (
                  <th key={c} scope="row" {...pinCell(i)}>
                    <Cell row={r} id={c} label={displayName(doc, c)} onAnnounce={onAnnounce} />
                  </th>
                ) : (
                  <td key={c} {...pinCell(i)}>
                    <Cell row={r} id={c} label={displayName(doc, c)} onAnnounce={onAnnounce} />
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className={hasSummary ? '' : 'h-base-foot-quiet'}>
            {columns.map((c, i) => {
              const kind = summaries[c]
              const val = kind ? (sums.get(c) ?? null) : null
              return (
                <td key={c} {...pinCell(i)}>
                  <button
                    type="button"
                    className="h-base-sum"
                    aria-haspopup="menu"
                    aria-label={kind ? `${displayName(doc, c)} ${kind}: ${toText(val)}. Change summary` : `Add a summary for ${displayName(doc, c)}`}
                    onClick={(e) => setMenu({ id: c, el: e.currentTarget })}
                  >
                    {kind ? (
                      <>
                        <span className="h-base-sum-kind">{kind}</span> {toText(val)}
                      </>
                    ) : (
                      <span className="h-base-sum-add">Summary</span>
                    )}
                  </button>
                </td>
              )
            })}
          </tr>
        </tfoot>
      </table>
      {head && <Menu anchor={head.el} label={`${displayName(doc, head.id)} column`} onClose={() => setHead(null)} items={headItems(head.id)} />}
      {menu && (
        <Menu
          anchor={menu.el}
          label="Summary"
          onClose={() => setMenu(null)}
          items={[
            ...SUMMARIES.map((k) => ({
              label: k,
              icon: summaries[menu.id] === k ? ('check' as const) : undefined,
              onSelect: () => onPatchView({ summaries: { ...rawSummaries(doc, result), [menu.id]: k } }),
            })),
            ...(summaries[menu.id]
              ? (['separator', { label: 'No summary', icon: 'x', onSelect: () => onPatchView({ summaries: withoutKey(rawSummaries(doc, result), menu.id) }) }] as MenuEntry[])
              : []),
          ]}
        />
      )}
    </div>
  )
}

const rawSummaries = (_doc: BaseDoc, result: Result) => ({ ...result.view.summaries })
const withoutKey = (o: Record<string, string>, k: string) => {
  const { [k]: _, ...rest } = o
  return Object.keys(rest).length ? rest : null
}

/**
 * A card's picture. Images from the web load only when a note names them
 * directly: a formula could build a web address out of your notes and send
 * them to someone else's server.
 */
function CardImage({ vault, value, remote }: { vault: Vault; value: Value | EvalError; remote: boolean }) {
  const v = value instanceof EvalError ? null : Array.isArray(value) ? (value[0] ?? null) : value
  const path = v instanceof BaseLink ? v.path : v instanceof BaseFile ? v.info.path : typeof v === 'string' ? (vault.resolveLink(v.replace(/^!?\[\[|\]\]$/g, '')) ?? null) : null
  const local = path && /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(path) ? path : null
  const loaded = useAssetUrl(vault, local)
  const direct = !local && remote && typeof v === 'string' && /^https:\/\/[^\s?#]+\.(png|jpe?g|gif|webp|avif|svg)$/i.test(v) ? v : null
  const src = direct ?? loaded
  if (!src) return <div className="h-base-card-img h-base-card-img-empty" aria-hidden />
  return <img className="h-base-card-img" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />
}

function Cards({ doc, result, rows, vault, onAnnounce }: ResultsProps & { rows: Row[] }) {
  const open = useOpen()
  const { view, columns } = result
  const rest = columns.filter((c) => c !== 'file.name' && c !== 'file.basename')
  return (
    <ul className="h-base-cards">
      {rows.map((r) => (
        <li key={r.file.path} className="h-base-card">
          {view.image && <CardImage vault={vault} value={r.get(view.image)} remote={view.image.startsWith('note.')} />}
          <button type="button" className="h-base-card-title" data-path={r.file.path} onClick={(e) => open(r.file.path, e)}>
            {r.file.basename}
          </button>
          {rest.length > 0 && (
            <dl>
              {rest.map((c) => (
                <div key={c}>
                  <dt>{displayName(doc, c)}</dt>
                  <dd>
                    <Cell row={r} id={c} label={displayName(doc, c)} onAnnounce={onAnnounce} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </li>
      ))}
    </ul>
  )
}

function List({ doc, result, rows }: ResultsProps & { rows: Row[] }) {
  const open = useOpen()
  const rest = result.columns.filter((c) => c !== 'file.name' && c !== 'file.basename')
  return (
    <ul className="h-base-plain">
      {rows.map((r) => (
        <li key={r.file.path}>
          <button type="button" className="h-base-name" data-path={r.file.path} onClick={(e) => open(r.file.path, e)}>
            {r.file.basename}
          </button>
          {rest.map((c) => {
            const v = r.get(c)
            if (v === null || v === '' || (Array.isArray(v) && !v.length)) return null
            return (
              <span key={c} className="h-base-meta">
                <span className="h-visually-hidden">{displayName(doc, c)}: </span>
                <ValueView v={v} />
              </span>
            )
          })}
        </li>
      ))}
    </ul>
  )
}
