import { BaseDate, BaseFile, BaseLink, type BaseDoc, EvalError, parseDate, type Result, toText, type Value } from '@hatch/bases'
import type { FrontmatterValue } from '@hatch/markdown'
import type { Vault } from '@hatch/vault'
import { memo } from 'react'
import { useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'

const DATE_ONLY = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const DATE_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/

/** Pieces the result views share: the props they get, value display, and the New row. Part of BasesView.tsx. */

export interface ResultsProps {
  doc: BaseDoc
  result: Result
  vault: Vault
  onChange(fn: (d: BaseDoc) => BaseDoc): void
  onPatchView(p: Record<string, unknown>): void
  onAnnounce(s: string): void
  /** Make a note that shows up here, with extra properties (a board column's value) */
  onNew(extra?: Record<string, FrontmatterValue>): void
}

/** Notes open beside the collection, so it stays in view. Anything else, or with Cmd or Ctrl held, opens in place */
export function useOpen() {
  const store = useStore()
  return (path: string, e?: { metaKey: boolean; ctrlKey: boolean }) =>
    path.endsWith('.md') && !e?.metaKey && !e?.ctrlKey ? store.set({ peek: path }) : void store.flushActive().then(() => store.open(path))
}

/** A value, shown read-only */
export const ValueView = memo(function ValueView({ v }: { v: Value | EvalError }) {
  const open = useOpen()
  if (v instanceof EvalError) return <span className="h-base-err">{v.message}</span>
  if (v === null || v === '') return null
  if (typeof v === 'boolean')
    return (
      <span className="h-base-bool" role="img" aria-label={v ? 'Yes' : 'No'}>
        {v ? <Icon name="check" size={14} /> : null}
      </span>
    )
  if (v instanceof BaseLink || v instanceof BaseFile) {
    const p = v instanceof BaseFile ? v.info.path : v.path
    return p ? (
      <button type="button" className="h-base-link" onClick={() => open(p)}>
        {v.toString()}
      </button>
    ) : (
      <span className="h-base-unresolved">{v.toString()}</span>
    )
  }
  if (Array.isArray(v)) {
    return (
      <span className="h-base-chips">
        {v.slice(0, 20).map((x, i) => (
          <span key={i} className="h-base-chip">
            {x instanceof BaseLink || x instanceof BaseFile ? <ValueView v={x} /> : toText(x)}
          </span>
        ))}
        {v.length > 20 && <span className="h-base-chip">+{v.length - 20}</span>}
      </span>
    )
  }
  if (typeof v === 'number') return <span className="h-base-num">{v.toLocaleString(undefined, { maximumFractionDigits: 4, useGrouping: false })}</span>
  // A property written as 2026-12-20 is a date, so it reads like one (Dec 20, 2026), the way the properties panel shows it
  const date = v instanceof BaseDate ? v : typeof v === 'string' && ISO_DAY.test(v) ? parseDate(v) : null
  if (date)
    return (
      <time className="h-base-date" dateTime={toText(v)}>
        {(date.hasTime ? DATE_TIME : DATE_ONLY).format(date.ms)}
      </time>
    )
  return <>{toText(v)}</>
})

/**
 * What a cell can edit as text: one-line values, and lists whose items have
 * no commas. Anything else is shown but edited in the note.
 */
export function editable(before: unknown): boolean {
  if (before === undefined || before === null) return true
  if (typeof before === 'string') return !/[\r\n]/.test(before) && !/^[|>][-+0-9]*$/.test(before)
  if (typeof before === 'number' || typeof before === 'boolean') return true
  if (Array.isArray(before)) return before.every((x) => x === null || typeof x === 'number' || typeof x === 'boolean' || (typeof x === 'string' && !/[,\r\n]/.test(x)))
  return false
}

export function NewRow({ onNew, label = 'New' }: { onNew(): void; label?: string }) {
  return (
    <button type="button" className="h-base-newrow" onClick={onNew}>
      <Icon name="plus" size={14} /> {label}
    </button>
  )
}
