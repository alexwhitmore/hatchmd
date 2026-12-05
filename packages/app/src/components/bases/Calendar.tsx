import { asDate, parseDate, displayName, EvalError, type Row } from '@hatch/bases'
import { type KeyboardEvent, useRef, useState } from 'react'
import { useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { Button, IconButton } from '../ui.tsx'
import { guessDate } from './viewTypes.ts'
import { type ResultsProps, useOpen } from './cells.tsx'

/** The calendar view: notes on the days a date property names. Part of BasesView.tsx. */

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const dayOf = (key: string) => parseDate(key)!.d

/** The day weeks start on where the person is (0 is Sunday) */
function weekStart(): number {
  try {
    const l = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } }
    return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 7) % 7
  } catch {
    return 0
  }
}

const long = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const CAL_MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
const CAL_PER_DAY = 20

export function Calendar({ doc, result, onAnnounce, onNew }: ResultsProps) {
  const store = useStore()
  const open = useOpen()
  const ref = useRef<HTMLDivElement>(null)
  const [today] = useState(() => new Date())
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1))
  const [over, setOver] = useState<string | null>(null)
  const [first] = useState(weekStart)
  const prop = result.view.date ?? guessDate(result.rows.map((r) => r.file))
  if (!prop) {
    return (
      <div className="h-base-empty">
        <Icon name="calendar" size={20} />
        <p>Pick a date property in Edit view.</p>
      </div>
    )
  }
  const editable = prop.startsWith('note.')
  const key = prop.slice(5)
  const byDay = new Map<string, Row[]>()
  const undated: Row[] = []
  for (const r of result.rows) {
    const v = r.get(prop)
    const d = v instanceof EvalError ? null : asDate(v)
    if (!d) {
      // Only notes can be given a date
      if (r.file.props) undated.push(r)
    } else {
      const k = dayKey(d.d)
      byDay.set(k, [...(byDay.get(k) ?? []), r])
    }
  }
  const lead = (month.getDay() - first + 7) % 7
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => addDays(month, i - lead))
  const todayKey = dayKey(today)

  const move = async (r: Row, day: string) => {
    if (!editable || !r.file.props) return null
    const raw = r.file.props[key]
    const was = typeof raw === 'string' ? parseDate(raw) : null
    // A time of day stays as it was. One given with a zone is written in local time, so it lands on the day it was dropped on
    const zoned = typeof raw === 'string' && /(Z|[+-]\d{2}:?\d{2})$/.test(raw.trim())
    const time = !was?.hasTime ? '' : zoned ? `T${String(was.d.getHours()).padStart(2, '0')}:${String(was.d.getMinutes()).padStart(2, '0')}` : (raw as string).trim().slice(10)
    if (!(await store.setNoteProperty(r.file.path, key, day + time))) return null
    onAnnounce(`Moved ${r.file.basename} to ${long(dayOf(day))}`)
    const d = dayOf(day)
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1))
    return d
  }
  // After a move from the keyboard, focus follows the note to its new day once it shows there
  const follow = (path: string, day: string, tries = 30) => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-day="${day}"] [data-path="${CSS.escape(path)}"]`)
    if (el) el.focus()
    else if (tries > 0) requestAnimationFrame(() => follow(path, day, tries - 1))
  }
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, r: Row, from: string | null) => {
    const by = CAL_MOVES[e.key]
    if (!e.altKey || by === undefined || !editable) return
    e.preventDefault()
    const day = dayKey(addDays(from ? dayOf(from) : today, from ? by : 0))
    void move(r, day).then((d) => d && follow(r.file.path, day))
  }
  const note = (r: Row, day: string | null) => (
    <li key={r.file.path}>
      <button
        type="button"
        className="h-base-cal-note"
        data-path={r.file.path}
        draggable={editable}
        aria-keyshortcuts={editable ? 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown' : undefined}
        onDragStart={(e) => e.dataTransfer.setData('text/x-hatch-path', r.file.path)}
        onClick={(e) => open(r.file.path, e)}
        onKeyDown={(e) => onKey(e, r, day)}
      >
        {r.file.basename}
      </button>
    </li>
  )
  const drop = (day: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!editable) return
      e.preventDefault()
      setOver(day)
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setOver(null)
      const r = result.rows.find((x) => x.file.path === e.dataTransfer.getData('text/x-hatch-path'))
      if (r) void move(r, day)
    },
  })
  const step = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1))
  const title = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  return (
    <div ref={ref} className="h-base-cal" aria-label={`Calendar by ${displayName(doc, prop)}`}>
      <div className="h-base-cal-head">
        <h2 aria-live="polite">{title}</h2>
        <Button onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</Button>
        <IconButton icon="back" label="Previous month" onClick={() => step(-1)} />
        <IconButton icon="forward" label="Next month" onClick={() => step(1)} />
      </div>
      <div className="h-base-cal-week" aria-hidden="true">
        {cells.slice(0, 7).map((d) => (
          <span key={d.getDay()}>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
        ))}
      </div>
      <ol className="h-base-cal-grid">
        {cells.map((d) => {
          const k = dayKey(d)
          const rows = byDay.get(k) ?? []
          const cls = ['h-base-cal-day', d.getMonth() !== month.getMonth() && 'out', k === todayKey && 'today', !rows.length && 'blank', over === k && 'over'].filter(Boolean).join(' ')
          return (
            <li key={k} className={cls} data-day={k} aria-current={k === todayKey ? 'date' : undefined} {...drop(k)}>
              <div className="h-base-cal-date">
                <time dateTime={k}>
                  <span className="h-base-cal-num" aria-hidden="true">
                    {d.getDate() === 1 && <span className="h-base-cal-month">{d.toLocaleDateString(undefined, { month: 'short' })}</span>}
                    <span className="h-base-cal-d">{d.getDate()}</span>
                  </span>
                  <span className="h-base-cal-long" aria-hidden="true">
                    {shortDay(d)}
                  </span>
                  <span className="h-visually-hidden">{long(d)}</span>
                </time>
                {editable && <IconButton icon="plus" size="sm" className="h-base-cal-add" label={`New note on ${long(d)}`} onClick={() => onNew({ [key]: k })} />}
              </div>
              {rows.length > 0 && (
                <ul>
                  {rows.slice(0, CAL_PER_DAY).map((r) => note(r, k))}
                  {rows.length > CAL_PER_DAY && <li className="h-base-cal-more">{rows.length - CAL_PER_DAY} more</li>}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
      {undated.length > 0 && (
        <section className="h-base-cal-undated" aria-label="No date">
          <h3>
            No date <span className="h-badge">{undated.length}</span>
          </h3>
          <ul>
            {undated.slice(0, 50).map((r) => note(r, null))}
            {undated.length > 50 && <li className="h-base-cal-more">{undated.length - 50} more</li>}
          </ul>
        </section>
      )}
      {editable ? (
        <p className="h-base-hint">Drag a note to another day, or press Alt and an arrow key to move it.</p>
      ) : (
        <p className="h-base-hint">Notes move between days when the dates come from a note property.</p>
      )}
    </div>
  )
}
