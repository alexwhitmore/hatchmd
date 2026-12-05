import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, Popover } from './ui.tsx'

/** A day as YYYY-MM-DD in local time */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const addMonths = (d: Date, n: number) => {
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1)
  // The 31st into a 30-day month lands on the 30th, not the next month's 1st
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  return new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last))
}

/** The first day of the week where this person lives: Monday in most of the world, Sunday in the US */
type WeekLocale = Intl.Locale & { getWeekInfo?(): { firstDay: number }; weekInfo?: { firstDay: number } }
function weekStart(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as WeekLocale
    const info = locale.getWeekInfo?.() ?? locale.weekInfo
    return info ? info.firstDay % 7 : 0
  } catch {
    return 0
  }
}

/**
 * Hatch's date picker: a month in a popover, the way the rest of Hatch picks
 * things, instead of the browser's own date field (drawn differently by every
 * browser, and never in Hatch's style). Follows the WAI-ARIA date picker
 * dialog: arrows move a day or a week, Page Up and Down a month, Home and End
 * the week, Enter picks, Escape closes.
 */
export function DatePicker({ anchor, value, label, onChange, onClose }: { anchor: HTMLElement; value: string | null; label: string; onChange(value: string | null): void; onClose(): void }) {
  // Read once: a picker left open past midnight keeps the day it opened on
  const [today] = useState(() => new Date())
  const picked = value ? parse(value) : null
  const [focus, setFocus] = useState<Date>(picked ?? today)
  const grid = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const first = weekStart()
  const month = new Date(focus.getFullYear(), focus.getMonth(), 1)
  const lead = (month.getDay() - first + 7) % 7
  const start = addDays(month, -lead)
  const weeks = Math.ceil((lead + new Date(focus.getFullYear(), focus.getMonth() + 1, 0).getDate()) / 7)
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
  const weekdays = Array.from({ length: 7 }, (_, i) => addDays(start, i).toLocaleDateString(undefined, { weekday: 'narrow' }))
  const weekdayNames = Array.from({ length: 7 }, (_, i) => addDays(start, i).toLocaleDateString(undefined, { weekday: 'long' }))
  const title = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

  // Opens on the chosen day (or today), not the month buttons
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus())
    return () => cancelAnimationFrame(raf)
  }, [])
  // Keyboard moves keep focus on the day they land on
  useLayoutEffect(() => {
    if (!moved.current) return
    moved.current = false
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }, [focus])
  const go = (d: Date) => {
    moved.current = true
    setFocus(d)
  }
  const pick = (d: Date | null) => {
    onChange(d ? iso(d) : null)
    onClose()
  }
  const onKey = (e: KeyboardEvent) => {
    const day = (focus.getDay() - first + 7) % 7
    const to: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      Home: () => addDays(focus, -day),
      End: () => addDays(focus, 6 - day),
      PageUp: () => addMonths(focus, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, e.shiftKey ? 12 : 1),
    }
    const next = to[e.key]
    if (!next) return
    e.preventDefault()
    go(next())
  }

  return (
    <Popover anchor={anchor} label={label} onClose={onClose} className="h-datepicker">
      <div className="h-datepicker-head">
        <span className="h-datepicker-title" aria-live="polite">
          {title}
        </span>
        <IconButton icon="chevron" size="sm" className="h-datepicker-prev" label="Previous month" onClick={() => setFocus(addMonths(focus, -1))} />
        <IconButton icon="chevron" size="sm" label="Next month" onClick={() => setFocus(addMonths(focus, 1))} />
      </div>
      <div ref={grid} role="grid" tabIndex={-1} aria-label={title} className="h-datepicker-grid" onKeyDown={onKey}>
        <div role="row" className="h-datepicker-row">
          {weekdays.map((w, i) => (
            <span key={weekdayNames[i]} role="columnheader" aria-label={weekdayNames[i]} className="h-datepicker-weekday">
              {w}
            </span>
          ))}
        </div>
        {Array.from({ length: weeks }, (_, w) => (
          <div key={w} role="row" className="h-datepicker-row">
            {days.slice(w * 7, w * 7 + 7).map((d) => {
              const key = iso(d)
              const selected = !!picked && key === iso(picked)
              return (
                <span key={key} role="gridcell" aria-selected={selected || undefined}>
                  <button
                    type="button"
                    className="h-datepicker-day"
                    data-outside={d.getMonth() !== month.getMonth() || undefined}
                    data-today={key === iso(today) || undefined}
                    aria-pressed={selected}
                    aria-label={d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
                    aria-current={key === iso(today) ? 'date' : undefined}
                    tabIndex={key === iso(focus) ? 0 : -1}
                    data-autofocus={key === iso(focus) || undefined}
                    onClick={() => pick(d)}
                  >
                    {d.getDate()}
                  </button>
                </span>
              )
            })}
          </div>
        ))}
      </div>
      <div className="h-datepicker-foot">
        <Button size="sm" variant="ghost" onClick={() => pick(today)}>
          Today
        </Button>
        {value ? (
          <Button size="sm" variant="ghost" onClick={() => pick(null)}>
            Clear
          </Button>
        ) : null}
      </div>
    </Popover>
  )
}
