import {
  addView,
  type BaseDoc,
  displayName,
  type FileInfo,
  formulas as formulasOf,
  parseExpr,
  removeView,
  type Result,
  viewTemplate,
  setDisplayName,
  setFormula,
  simpleFilters,
  updateView,
  validFormulaName,
  viewFiltersRaw,
  type ViewInfo,
} from '@hatch/bases'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { isImeKey } from '@hatch/ui-dom'
import { useAppState } from '../../store.ts'
import { listTemplates, readTemplateSettings } from '../../templates.ts'
import { useDraft, useResetOn } from '../../hooks.ts'
import { Icon, type IconName } from '../Icon.tsx'
import { Button, Dialog, Menu, type MenuEntry, Popover } from '../ui.tsx'
import { FILE_PROPS, VIEW_TYPES, guessDate, iconFor } from './viewTypes.ts'
import { Select, type SelectOption } from '../Select.tsx'

const DIRECTIONS: readonly SelectOption<'ASC' | 'DESC'>[] = [
  { value: 'ASC', label: 'Ascending' },
  { value: 'DESC', label: 'Descending' },
]

/** The collection toolbar: views, filters, sort, properties and view options, and the source editor. Part of BasesView.tsx. */

interface ToolbarProps {
  doc: BaseDoc
  views: ViewInfo[]
  index: number
  result: Result
  files: FileInfo[]
  onPick(i: number): void
  onChange(fn: (d: BaseDoc) => BaseDoc): void
  onPatchView(patch: Record<string, unknown>): void
  onSource(): void
  onAnnounce(s: string): void
}

export function Toolbar({ doc, views, index, result, files, onPick, onChange, onPatchView, onSource, onAnnounce }: ToolbarProps) {
  const [open, setOpen] = useState<{ what: 'filter' | 'sort' | 'props' | 'add' | 'more'; el: HTMLElement } | null>(null)
  const [options, setOptions] = useState(false)
  const view = views[index]!
  const toggle = (what: 'filter' | 'sort' | 'props' | 'add' | 'more') => (e: React.MouseEvent<HTMLButtonElement>) => setOpen(open?.what === what ? null : { what, el: e.currentTarget })
  const tabs = useRef<HTMLDivElement>(null)
  const onTabKey = (e: KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const next = (index + dir + views.length) % views.length
    onPick(next)
    requestAnimationFrame(() => tabs.current?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus())
  }
  const viewFilters = simpleFilters(viewFiltersRaw(doc, index))
  const filterCount = viewFilters ? viewFilters.items.length : 1
  return (
    <div className="h-base-bar">
      <div className="h-base-tabrow">
        <div className="h-base-tabs" role="tablist" aria-label="Views" tabIndex={-1} ref={tabs} onKeyDown={onTabKey}>
          {views.map((v, i) => (
            <button
              type="button"
              key={i}
              id={`h-base-tab-${i}`}
              role="tab"
              aria-selected={i === index}
              aria-controls="h-base-panel"
              tabIndex={i === index ? 0 : -1}
              className="h-base-tab"
              onClick={() => onPick(i)}
            >
              <Icon name={iconFor(v.type)} size={15} />
              <span>{v.name}</span>
            </button>
          ))}
        </div>
        <button type="button" className="h-icon-btn" aria-label="Add a view" aria-haspopup="menu" aria-expanded={open?.what === 'add'} onClick={toggle('add')}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      <div className="h-base-tools">
        <span className="h-base-count" aria-live="polite">
          {result.total === result.rows.length ? `${result.total} ${result.total === 1 ? 'result' : 'results'}` : `${result.rows.length} of ${result.total}`}
        </span>
        <ToolButton icon="filter" label="Filter" count={filterCount} expanded={open?.what === 'filter'} onClick={toggle('filter')} />
        <ToolButton icon="sort" label="Sort" count={view.sort.length + (view.groupBy ? 1 : 0)} expanded={open?.what === 'sort'} onClick={toggle('sort')} />
        <ToolButton icon="table" label="Properties" expanded={open?.what === 'props'} onClick={toggle('props')} />
        <button type="button" className="h-icon-btn" aria-label="View options" aria-haspopup="menu" aria-expanded={open?.what === 'more'} onClick={toggle('more')}>
          <Icon name="more" size={16} />
        </button>
      </div>
      {open?.what === 'add' && (
        <Menu
          anchor={open.el}
          label="Add a view"
          onClose={() => setOpen(null)}
          items={VIEW_TYPES.map((t) => ({
            label: t.label,
            icon: t.icon,
            onSelect: () => {
              const guess = guessColumns(files)
              onChange((d) => {
                const next = addView(d, t.type, uniqueName(views, t.label), index)
                if (t.type === 'board' && guess) return updateView(next, views.length, { groupBy: { property: guess, direction: 'ASC' } })
                if (t.type === 'chart' && guess) return updateView(next, views.length, { x: guess, groupBy: null })
                const day = t.type === 'calendar' ? guessDate(files) : null
                if (day) return updateView(next, views.length, { date: day, groupBy: null })
                return next
              })
              onPick(views.length)
              onAnnounce(`Added a ${t.label.toLowerCase()} view`)
            },
          }))}
        />
      )}
      {open?.what === 'more' && (
        <Menu
          anchor={open.el}
          label="View options"
          onClose={() => setOpen(null)}
          items={[
            { label: 'Edit view', icon: 'settings', onSelect: () => setOptions(true) },
            { label: 'Duplicate view', icon: 'copy', onSelect: () => (onChange((d) => addView(d, view.type, uniqueName(views, view.name), index)), onPick(views.length)) },
            ...VIEW_TYPES.filter((t) => t.type !== view.type).map((t) => ({ label: `Show as ${t.label.toLowerCase()}`, icon: t.icon, onSelect: () => onPatchView({ type: t.type }) })),
            'separator' as const,
            { label: 'Edit as YAML', icon: 'edit', onSelect: onSource },
            ...(views.length > 1
              ? (['separator', { label: 'Delete view', icon: 'trash', danger: true, onSelect: () => (onChange((d) => removeView(d, index)), onPick(Math.max(0, index - 1))) }] as MenuEntry[])
              : []),
          ]}
        />
      )}
      {open?.what === 'filter' && (
        <Popover anchor={open.el} label="Filters" onClose={() => setOpen(null)} className="h-base-pop">
          <FilterEditor doc={doc} index={index} onPatchView={onPatchView} onSource={onSource} />
        </Popover>
      )}
      {open?.what === 'sort' && (
        <Popover anchor={open.el} label="Sort and group" onClose={() => setOpen(null)} className="h-base-pop">
          <SortEditor doc={doc} view={view} files={files} onPatchView={onPatchView} />
        </Popover>
      )}
      {open?.what === 'props' && (
        <Popover anchor={open.el} label="Properties" onClose={() => setOpen(null)} className="h-base-pop h-base-pop-wide">
          <PropertiesEditor doc={doc} view={view} index={index} files={files} onChange={onChange} onPatchView={onPatchView} />
        </Popover>
      )}
      <ViewOptions open={options} doc={doc} view={view} index={index} files={files} onClose={() => setOptions(false)} onPatchView={onPatchView} />
    </div>
  )
}

/** A property that makes good columns: status, stage or type if notes have one */
function guessColumns(files: FileInfo[]): string | null {
  const keys = new Map<string, number>()
  for (const f of files) if (f.props) for (const [k, v] of Object.entries(f.props)) if (typeof v === 'string') keys.set(k, (keys.get(k) ?? 0) + 1)
  for (const k of ['status', 'stage', 'state', 'type', 'category']) if (keys.has(k)) return `note.${k}`
  const top = [...keys].sort((a, b) => b[1] - a[1])[0]
  return top ? `note.${top[0]}` : null
}

const uniqueName = (views: ViewInfo[], base: string) => {
  let name = base
  for (let n = 2; views.some((v) => v.name === name); n++) name = `${base} ${n}`
  return name
}

function ToolButton({ icon, label, count, expanded, onClick }: { icon: IconName; label: string; count?: number; expanded: boolean; onClick(e: React.MouseEvent<HTMLButtonElement>): void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={`h-base-tool ${count ? 'active' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={count ? `${label}, ${count} set` : label}
      onClick={onClick}
    >
      <Icon name={icon} size={15} />
      <span>{label}</span>
      {!!count && (
        <span className="h-badge accent" aria-hidden="true">
          {count}
        </span>
      )}
    </Button>
  )
}

/** Every property a column could show: file fields, note properties in the vault, formulas */
function propertyChoices(doc: BaseDoc, files: FileInfo[]): string[] {
  const note = new Set<string>()
  for (const f of files) if (f.props) for (const k of Object.keys(f.props)) note.add(k)
  return [...FILE_PROPS, ...[...note].sort((a, b) => a.localeCompare(b)).map((k) => `note.${k}`), ...Object.keys(formulasOf(doc)).map((k) => `formula.${k}`)]
}

function PropertySelect({
  doc,
  files,
  value,
  onChange,
  label,
  allowNone,
}: {
  doc: BaseDoc
  files: FileInfo[]
  value: string | null
  onChange(v: string | null): void
  label: string
  allowNone?: string
}) {
  const choices = useMemo(() => propertyChoices(doc, files), [doc, files])
  const all = value && !choices.includes(value) ? [value, ...choices] : choices
  return (
    <Select
      label={label}
      value={value ?? ''}
      onChange={(v) => onChange(v || null)}
      options={[
        ...(allowNone !== undefined ? [{ value: '', label: allowNone }] : []),
        ...all.map((c) => ({ value: c, label: displayName(doc, c), hint: c.startsWith('file.') ? 'file' : c.startsWith('formula.') ? 'formula' : undefined })),
      ]}
    />
  )
}

function FilterEditor({ doc, index, onPatchView, onSource }: { doc: BaseDoc; index: number; onPatchView(p: Record<string, unknown>): void; onSource(): void }) {
  const raw = viewFiltersRaw(doc, index)
  const simple = simpleFilters(raw)
  const global = doc.data.filters
  const [rows, setRows] = useState<string[]>(simple?.items ?? [])
  const mode = simple?.mode ?? 'and'
  // The file changed (sync, another app): show what it says now, keeping a blank row being filled in
  const saved = JSON.stringify(simple?.items ?? [])
  useResetOn(saved, () => setRows((r) => (JSON.stringify(r.filter((x) => x.trim())) === saved ? r : (JSON.parse(saved) as string[]))))
  const save = (items: string[], m = mode) => {
    const clean = items.map((s) => s.trim()).filter(Boolean)
    onPatchView({ filters: clean.length ? { [m]: clean } : null })
  }
  return (
    <div className="h-base-filters">
      <h2>Filters</h2>
      {global !== undefined && global !== null && (
        <p className="h-base-hint">
          {collectionScope(global)}{' '}
          <button type="button" className="h-linkbtn" onClick={onSource}>
            Edit as YAML
          </button>
        </p>
      )}
      {!simple ? (
        <p className="h-base-hint">
          This view's filters are nested.{' '}
          <button type="button" className="h-linkbtn" onClick={onSource}>
            Edit them as YAML
          </button>
        </p>
      ) : (
        <>
          {rows.length > 1 && (
            <label className="h-base-row">
              <span>Show notes that match</span>
              <Select
                value={mode}
                onChange={(v) => save(rows, v)}
                options={[
                  { value: 'and', label: 'all of these' },
                  { value: 'or', label: 'any of these' },
                ]}
              />
            </label>
          )}
          <ul className="h-base-list">
            {rows.map((r, i) => (
              <li key={i}>
                <ExprInput
                  value={r}
                  label={`Filter ${i + 1}`}
                  placeholder='status != "done"'
                  onCommit={(v) => {
                    const next = rows.map((x, j) => (j === i ? v : x))
                    setRows(next)
                    save(next)
                  }}
                />
                <button
                  type="button"
                  className="h-icon-btn"
                  aria-label={`Remove filter ${i + 1}`}
                  onClick={() => {
                    const next = rows.filter((_, j) => j !== i)
                    setRows(next)
                    save(next)
                  }}
                >
                  <Icon name="x" size={14} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="h-ghost-btn h-base-add" onClick={() => setRows([...rows, ''])}>
            <Icon name="plus" size={14} /> Add filter
          </button>
          <p className="h-base-hint">
            For example <code>file.hasTag("book")</code>, <code>file.inFolder("Projects")</code> or <code>due &lt; today()</code>.
          </p>
        </>
      )}
    </div>
  )
}

/** A text field for an expression that checks it as you type and commits on Enter or blur */
function ExprInput({ value, label, placeholder, onCommit }: { value: string; label: string; placeholder?: string; onCommit(v: string): void }) {
  const [text, setText] = useDraft(value)
  const id = useId()
  let error: string | null = null
  if (text.trim()) {
    try {
      parseExpr(text)
    } catch (e) {
      error = (e as Error).message
    }
  }
  const commit = () => {
    if (!error && text !== value) onCommit(text)
  }
  return (
    <span className="h-base-expr">
      <input
        className="h-input"
        value={text}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={error ? id : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeKey(e)) commit()
        }}
      />
      {error && (
        <span id={id} className="h-base-expr-err">
          {error}
        </span>
      )}
    </span>
  )
}

function SortEditor({ doc, view, files, onPatchView }: { doc: BaseDoc; view: ViewInfo; files: FileInfo[]; onPatchView(p: Record<string, unknown>): void }) {
  const save = (sort: ViewInfo['sort']) => onPatchView({ sort: sort.length ? sort.map((s) => ({ property: s.property, direction: s.direction })) : null })
  return (
    <div className="h-base-filters">
      <h2>Sort</h2>
      <ul className="h-base-list">
        {view.sort.map((s, i) => (
          <li key={i}>
            <PropertySelect doc={doc} files={files} label={`Sort ${i + 1} by`} value={s.property} onChange={(v) => v && save(view.sort.map((x, j) => (j === i ? { ...x, property: v } : x)))} />
            <Select label={`Sort ${i + 1} direction`} value={s.direction} options={DIRECTIONS} onChange={(v) => save(view.sort.map((x, j) => (j === i ? { ...x, direction: v } : x)))} />
            <button type="button" className="h-icon-btn" aria-label={`Remove sort ${i + 1}`} onClick={() => save(view.sort.filter((_, j) => j !== i))}>
              <Icon name="x" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="h-ghost-btn h-base-add" onClick={() => save([...view.sort, { property: view.sort.length ? 'file.mtime' : 'file.name', direction: 'ASC' }])}>
        <Icon name="plus" size={14} /> Add sort
      </button>
      <h2>Group</h2>
      <div className="h-base-row">
        <PropertySelect
          doc={doc}
          files={files}
          label="Group by"
          allowNone="Don't group"
          value={view.groupBy?.property ?? null}
          onChange={(v) => onPatchView({ groupBy: v ? { property: v, direction: view.groupBy?.direction ?? 'ASC' } : null })}
        />
        {view.groupBy && (
          <Select label="Group order" value={view.groupBy.direction} options={DIRECTIONS} onChange={(v) => onPatchView({ groupBy: { property: view.groupBy!.property, direction: v } })} />
        )}
      </div>
    </div>
  )
}

function PropertiesEditor({
  doc,
  view,
  index,
  files,
  onChange,
  onPatchView,
}: {
  doc: BaseDoc
  view: ViewInfo
  index: number
  files: FileInfo[]
  onChange(fn: (d: BaseDoc) => BaseDoc): void
  onPatchView(p: Record<string, unknown>): void
}) {
  const [query, setQuery] = useState('')
  const [formula, setFormulaDraft] = useState<{ name: string; expr: string } | null>(null)
  const [formulaError, setFormulaError] = useState<string | null>(null)
  const shown = view.order.length ? view.order : ['file.name']
  const choices = propertyChoices(doc, files)
  const hidden = choices.filter((c) => !shown.includes(c) && displayName(doc, c).toLowerCase().includes(query.toLowerCase()))
  const setOrder = (order: string[]) => onPatchView({ order })
  const move = (i: number, d: -1 | 1) => {
    const next = [...shown]
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    setOrder(next)
  }
  const formulas = formulasOf(doc)
  return (
    <div className="h-base-filters">
      <h2>Shown</h2>
      <ul className="h-base-list">
        {shown.map((p, i) => (
          <li key={p}>
            <RenameInput value={displayName(doc, p)} label={`Name for ${p}`} onCommit={(name) => onChange((d) => setDisplayName(d, p, name && name !== displayName({ data: {} }, p) ? name : null))} />
            <span className="h-base-id">{p}</span>
            <button type="button" className="h-icon-btn" aria-label={`Move ${displayName(doc, p)} up`} data-tip="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
              <Icon name="back" size={14} className="h-base-rot" />
            </button>
            <button type="button" className="h-icon-btn" aria-label={`Move ${displayName(doc, p)} down`} data-tip="Move down" disabled={i === shown.length - 1} onClick={() => move(i, 1)}>
              <Icon name="forward" size={14} className="h-base-rot" />
            </button>
            <button type="button" className="h-icon-btn" aria-label={`Hide ${displayName(doc, p)}`} disabled={shown.length === 1} onClick={() => setOrder(shown.filter((x) => x !== p))}>
              <Icon name="x" size={14} />
            </button>
          </li>
        ))}
      </ul>
      <h2>Add a property</h2>
      <input className="h-input h-base-search" placeholder="Search properties" aria-label="Search properties" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="h-base-list h-base-choices">
        {hidden.slice(0, 50).map((p) => (
          <li key={p}>
            <button type="button" className="h-base-choice" onClick={() => setOrder([...shown, p])}>
              <Icon name="plus" size={14} />
              {displayName(doc, p)}
              <span className="h-base-id">{p}</span>
            </button>
          </li>
        ))}
        {!hidden.length && <li className="h-base-hint">No more properties</li>}
      </ul>
      <h2>Formulas</h2>
      <ul className="h-base-list">
        {Object.entries(formulas).map(([name, expr]) => (
          <li key={name} className="h-base-formula">
            <span className="h-base-fname">{name}</span>
            <ExprInput value={expr} label={`Formula ${name}`} onCommit={(v) => onChange((d) => setFormula(d, name, v))} />
            <button type="button" className="h-icon-btn" aria-label={`Delete formula ${name}`} onClick={() => onChange((d) => setFormula(d, name, null))}>
              <Icon name="trash" size={14} />
            </button>
          </li>
        ))}
      </ul>
      {formula ? (
        <form
          className="h-base-formula-new"
          onSubmit={(e) => {
            e.preventDefault()
            const name = formula.name.trim().replace(/[^\p{L}\p{N}_]+/gu, '_')
            if (!validFormulaName(name)) return setFormulaError('Use letters, numbers and underscores for the name')
            if (!formula.expr.trim()) return setFormulaError('Write the formula first')
            try {
              parseExpr(formula.expr)
            } catch {
              return
            }
            onChange((d) => updateView(setFormula(d, name, formula.expr.trim()), index, { order: [...shown.filter((x) => x !== `formula.${name}`), `formula.${name}`] }))
            setFormulaDraft(null)
            setFormulaError(null)
          }}
        >
          <input className="h-input" aria-label="Formula name" placeholder="Name" value={formula.name} onChange={(e) => setFormulaDraft({ ...formula, name: e.target.value })} />
          <ExprInput value={formula.expr} label="Formula" placeholder="price / pages" onCommit={(v) => setFormulaDraft({ ...formula, expr: v })} />
          <button type="submit" className="h-btn primary">
            Add
          </button>
          {formulaError && (
            <span className="h-base-expr-err" role="alert">
              {formulaError}
            </span>
          )}
        </form>
      ) : (
        <button type="button" className="h-ghost-btn h-base-add" onClick={() => setFormulaDraft({ name: '', expr: '' })}>
          <Icon name="plus" size={14} /> Add formula
        </button>
      )}
    </div>
  )
}

function RenameInput({ value, label, onCommit }: { value: string; label: string; onCommit(v: string): void }) {
  const [text, setText] = useDraft(value)
  return (
    <input
      className="h-input h-base-rename"
      value={text}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value && onCommit(text.trim())}
      onKeyDown={(e) => e.key === 'Enter' && !isImeKey(e) && (e.target as HTMLInputElement).blur()}
    />
  )
}

function ViewOptions({
  open,
  doc,
  view,
  index,
  files,
  onClose,
  onPatchView,
}: {
  open: boolean
  doc: BaseDoc
  view: ViewInfo
  index: number
  files: FileInfo[]
  onClose(): void
  onPatchView(p: Record<string, unknown>): void
}) {
  const [name, setName] = useState(view.name)
  const [limit, setLimit] = useState(view.limit ? String(view.limit) : '')
  const [type, setType] = useState(view.type)
  const [image, setImage] = useState(view.image)
  const [chart, setChart] = useState(view.chart)
  const [columns, setColumns] = useState(view.groupBy?.property ?? null)
  const [date, setDate] = useState(view.date)
  const vault = useAppState((s) => s.vault)
  const [template, setTemplate] = useState(viewTemplate(doc, index) ?? '')
  const [templates, setTemplates] = useState<string[]>([])
  useEffect(() => {
    if (open && vault) void readTemplateSettings(vault).then((t) => setTemplates(listTemplates(vault, t.folder)))
  }, [open, vault])
  // Each time it opens (or the view changes underneath), the form starts from the view as saved
  useResetOn(open ? view : null, () => {
    setTemplate(viewTemplate(doc, index) ?? '')
    setName(view.name)
    setLimit(view.limit ? String(view.limit) : '')
    setType(view.type)
    setImage(view.image)
    setChart(view.chart)
    setColumns(view.groupBy?.property ?? null)
    setDate(view.date)
  })
  return (
    <Dialog open={open} onClose={onClose} title="Edit view" className="h-base-dialog">
      <form
        className="h-base-form"
        onSubmit={(e) => {
          e.preventDefault()
          const n = Number(limit)
          onPatchView({
            name: name.trim() || view.name,
            limit: limit.trim() && n > 0 ? Math.floor(n) : null,
            type,
            image,
            template: template || null,
            ...(type === 'chart' ? { chart: chart.kind, x: chart.x, y: chart.y, aggregate: chart.aggregate } : {}),
            ...(type === 'calendar' ? { date } : {}),
            ...(type === 'board' ? { groupBy: columns ? { property: columns, direction: view.groupBy?.direction ?? 'ASC' } : null } : {}),
          })
          onClose()
        }}
      >
        <label className="h-base-field">
          <span>Name</span>
          <input className="h-input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="h-base-field">
          <span>Layout</span>
          <Select
            value={type}
            onChange={setType}
            options={[...VIEW_TYPES.map((t) => ({ value: t.type, label: t.label })), ...(VIEW_TYPES.some((t) => t.type === type) ? [] : [{ value: type, label: type }])]}
          />
        </label>
        <label className="h-base-field">
          <span>Show at most</span>
          <input className="h-input" inputMode="numeric" placeholder="All" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="h-base-field">
          <span>New notes start from</span>
          <Select
            value={template}
            onChange={setTemplate}
            options={[
              { value: '', label: 'A blank note' },
              ...[...new Set([...templates, ...(template ? [template] : [])])].map((t) => ({ value: t, label: t.split('/').pop()!.replace(/\.md$/, '') })),
            ]}
          />
        </label>
        {type === 'board' && (
          <label className="h-base-field">
            <span>Columns from</span>
            <PropertySelect doc={doc} files={files} label="Columns from" allowNone="Choose a property" value={columns} onChange={setColumns} />
          </label>
        )}
        {type === 'calendar' && (
          <div className="h-base-field">
            <span aria-hidden="true">Dates from</span>
            <PropertySelect doc={doc} files={files} label="Dates from" allowNone="The first date property" value={date} onChange={setDate} />
          </div>
        )}
        {type === 'chart' && (
          <>
            <label className="h-base-field">
              <span>Chart</span>
              <Select
                value={chart.kind}
                onChange={(kind) => setChart({ ...chart, kind })}
                options={[
                  { value: 'bar', label: 'Bars' },
                  { value: 'hbar', label: 'Sideways bars' },
                  { value: 'line', label: 'Line' },
                ]}
              />
            </label>
            <label className="h-base-field">
              <span>One {chart.kind === 'line' ? 'point' : 'bar'} for each</span>
              <PropertySelect doc={doc} files={files} label="Group by" allowNone="Choose a property" value={chart.x} onChange={(x) => setChart({ ...chart, x })} />
            </label>
            <label className="h-base-field">
              <span>Measure</span>
              <PropertySelect
                doc={doc}
                files={files}
                label="Measure"
                allowNone="Number of notes"
                value={chart.y}
                onChange={(y) => setChart({ ...chart, y, aggregate: y ? (chart.aggregate === 'count' ? 'sum' : chart.aggregate) : 'count' })}
              />
            </label>
            {chart.y && (
              <label className="h-base-field">
                <span>Add them up as</span>
                <Select
                  value={chart.aggregate}
                  onChange={(aggregate) => setChart({ ...chart, aggregate })}
                  options={[
                    { value: 'sum', label: 'Total' },
                    { value: 'average', label: 'Average' },
                    { value: 'min', label: 'Smallest' },
                    { value: 'max', label: 'Largest' },
                    { value: 'count', label: 'Count' },
                  ]}
                />
              </label>
            )}
          </>
        )}
        {type === 'cards' && (
          <label className="h-base-field">
            <span>Card image</span>
            <PropertySelect doc={doc} files={files} label="Card image" allowNone="None" value={image} onChange={setImage} />
          </label>
        )}
        <div className="h-base-actions">
          <button type="button" className="h-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="h-btn primary">
            Save
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function SourceEditor({
  title,
  text,
  problem,
  onSave,
  onCancel,
  read,
}: {
  title: string
  text: string
  problem: string | null
  onSave(text: string): Promise<void>
  onCancel: (() => void) | null
  read(): Promise<string>
}) {
  const [value, setValue] = useState(text)
  const [error, setError] = useState<string | null>(null)
  /** The file as it was when editing started, to notice changes made elsewhere meanwhile */
  const [from, setFrom] = useState(text)
  const [changed, setChanged] = useState<string | null>(null)
  const save = async (force: boolean) => {
    try {
      const disk = await read().catch(() => from)
      if (!force && disk !== from) {
        setChanged(disk)
        return
      }
      await onSave(value)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const id = useId()
  return (
    <div className="h-base h-base-source">
      <h1 className="h-base-source-title">{title}</h1>
      {problem && (
        <div className="h-base-broken" role="alert">
          <Icon name="alert" size={15} /> This collection can't be read: {problem}. Fix it below, or open it in another editor. Hatch won't change it until it reads.
        </div>
      )}
      <label htmlFor={id} className="h-visually-hidden">
        Collection settings as YAML
      </label>
      <textarea id={id} className="h-input" value={value} spellCheck={false} onChange={(e) => setValue(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} />
      {error && (
        <p id={`${id}-err`} className="h-base-expr-err" role="alert">
          {error}
        </p>
      )}
      {changed !== null && (
        <div className="h-base-broken" role="alert">
          <Icon name="alert" size={15} />
          <span>This collection changed somewhere else while you were editing.</span>
          <button
            type="button"
            className="h-btn"
            onClick={() => {
              setValue(changed)
              setFrom(changed)
              setChanged(null)
            }}
          >
            Load the new version
          </button>
          <button type="button" className="h-btn" onClick={() => void (setChanged(null), save(true))}>
            Save mine anyway
          </button>
        </div>
      )}
      <div className="h-base-actions">
        {onCancel && (
          <button type="button" className="h-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="h-btn primary" onClick={() => void save(false)}>
          Save
        </button>
      </div>
    </div>
  )
}

/** The collection-wide filters in words: the usual "notes in this folder" said plainly, anything else in general */
function collectionScope(global: unknown): string {
  const folder = /file\.inFolder\(\\?"([^"\\]+)/.exec(JSON.stringify(global))?.[1]
  return folder ? `Every view shows notes in ${folder} only.` : 'Every view also follows filters set for the whole collection.'
}
