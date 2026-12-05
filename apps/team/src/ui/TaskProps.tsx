import { DatePicker, Icon, Menu, type MenuEntry } from '@hatch/app/ui'
import { useMemo, useRef, useState } from 'react'
import { PRIORITIES, type Project, type Task } from '@hatch/team-model'
import { routeHref, useSession } from './state.ts'

type Patch = Record<string, string | string[] | null>

/**
 * A task's fields as Hatch shows a note's properties (`.h-props`): a quiet
 * name, then the value as a row you press. Status, priority and assignee
 * open a Hatch menu, the due date opens the date picker, labels are chips.
 */
export function TaskProps({ task, project, onChange, onLabels }: { task: Task; project: Project; onChange(patch: Patch): void; onLabels(change: (labels: string[]) => string[]): void }) {
  const { team } = useSession()
  const statuses = [...new Set([...project.statuses, task.status])]
  const members = team.info().members
  const parentPath = task.parent ? team.vault.resolveLink(task.parent, task.path) : null
  const parent = parentPath ? team.task(parentPath) : null
  const overdue = !!task.due && task.due < localToday() && !/^(done|canceled)$/i.test(task.status)

  return (
    <dl className="h-props t-props" aria-label="Task fields">
      <Prop name="Status">
        <Choice name="Status" value={task.status} options={statuses} onPick={(v) => onChange({ status: v })} />
      </Prop>
      <Prop name="Priority">
        <Choice name="Priority" value={task.priority} options={[...PRIORITIES]} empty="None" onPick={(v) => onChange({ priority: v === 'None' ? null : v })} />
      </Prop>
      <Prop name="Assignee">
        <Choice name="Assignee" value={task.assignee ?? ''} options={members} empty="No one" search="Find a person" onPick={(v) => onChange({ assignee: v || null })} />
      </Prop>
      <Prop name="Due">
        <Due value={task.due} overdue={overdue} onPick={(v) => onChange({ due: v })} />
      </Prop>
      <Prop name="Labels">
        <Labels value={task.labels} onChange={onLabels} />
      </Prop>
      {parent ? (
        <Prop name="Parent">
          <a className="h-row h-prop-edit t-prop-link" href={routeHref({ kind: 'task', path: parent.path })}>
            {parent.id ? <span className="t-id">{parent.id}</span> : null}
            {parent.title}
          </a>
        </Prop>
      ) : null}
    </dl>
  )
}

function Prop({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="h-prop">
      <dt className="h-prop-key">{name}</dt>
      <dd className="h-prop-val">{children}</dd>
    </div>
  )
}

/** One of a few values, from a Hatch menu. The current one carries a check */
function Choice({ name, value, options, empty, search, onPick }: { name: string; value: string; options: string[]; empty?: string; search?: string; onPick(v: string): void }) {
  const [at, setAt] = useState<HTMLElement | null>(null)
  const shown = value && value !== empty ? value : (empty ?? 'Empty')
  const isEmpty = !value || value === empty
  const items: MenuEntry[] = [
    ...(empty && !options.includes(empty) ? [{ label: empty, icon: isEmpty ? ('check' as const) : undefined, onSelect: () => onPick('') }, 'separator' as const] : []),
    ...options.map((o) => ({ label: o, icon: o === value ? ('check' as const) : undefined, onSelect: () => onPick(o) })),
  ]
  return (
    <>
      <button
        type="button"
        className={`h-row h-prop-edit ${isEmpty ? 'empty' : ''}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`${name}: ${shown}. Change`}
        data-priority={name === 'Priority' && !isEmpty ? value.toLowerCase() : undefined}
        onClick={(e) => setAt(at ? null : e.currentTarget)}
      >
        {shown}
      </button>
      {at ? <Menu anchor={at} label={name} items={items} search={search} onClose={() => setAt(null)} /> : null}
    </>
  )
}

function Due({ value, overdue, onPick }: { value: string | null; overdue: boolean; onPick(v: string | null): void }) {
  const [at, setAt] = useState<HTMLElement | null>(null)
  const shown = value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Empty'
  return (
    <>
      <button
        type="button"
        className={`h-row h-prop-edit ${value ? '' : 'empty'} ${overdue ? 't-overdue' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={!!at}
        aria-label={`Due: ${shown}${overdue ? ', overdue' : ''}. Change`}
        onClick={(e) => setAt(at ? null : e.currentTarget)}
      >
        {shown}
        {overdue ? <span className="t-overdue-note">Overdue</span> : null}
      </button>
      {at ? <DatePicker anchor={at} label="Due date" value={value} onChange={onPick} onClose={() => setAt(null)} /> : null}
    </>
  )
}

/** Labels as Hatch's property chips: an x on each, and a field to add one with what other tasks use */
function Labels({ value, onChange }: { value: string[]; onChange(change: (labels: string[]) => string[]): void }) {
  const { team } = useSession()
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  // Escape leaves without adding what was typed
  const cancelled = useRef(false)
  const used = useMemo(() => (adding ? [...new Set(team.tasks().flatMap((t) => t.labels))].filter((l) => !value.includes(l)).sort((a, b) => a.localeCompare(b)) : []), [adding, team, value])
  const add = () => {
    const t = text.trim()
    setText('')
    if (t && !value.includes(t)) onChange((now) => (now.includes(t) ? now : [...now, t]))
  }
  return (
    <>
      {value.map((l) => (
        <span key={l} className="h-prop-item removable">
          <span className="h-chip">{l}</span>
          <button type="button" className="h-icon-btn sm h-prop-remove" aria-label={`Remove ${l} from labels`} data-tip="Remove" onClick={() => onChange((now) => now.filter((x) => x !== l))}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      {!value.length && !adding ? <span className="h-prop-empty">Empty</span> : null}
      {adding ? (
        <>
          <input
            className="h-input sm h-prop-add-item"
            value={text}
            autoFocus
            list="t-label-suggestions"
            placeholder="Add a label"
            aria-label="Add a label"
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              if (cancelled.current) setText('')
              else add()
              cancelled.current = false
              setAdding(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault()
                add()
              } else if (e.key === 'Backspace' && !text && value.length) onChange((now) => now.slice(0, -1))
              else if (e.key === 'Escape') {
                e.preventDefault()
                cancelled.current = true
                e.currentTarget.blur()
              }
            }}
          />
          <datalist id="t-label-suggestions">
            {used.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </datalist>
        </>
      ) : (
        <button type="button" className="h-icon-btn sm h-prop-plus" aria-label="Add a label" data-tip="Add" onClick={() => setAdding(true)}>
          <Icon name="plus" size={12} />
        </button>
      )}
    </>
  )
}

const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
