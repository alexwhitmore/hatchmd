import { readAgentLog } from '@hatch/vault'
import { type CSSProperties, type KeyboardEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Select } from '../components/Select.tsx'
import { Segmented } from '../components/ui.tsx'
import type { Store } from '../store.ts'
import { type AttentionMap, buildMap, type DotNote, type MapNote, type Span, type Touch, type Who } from './map.ts'

/**
 * The Attention panel: one row per area, its notes as dots on a line from the
 * start of the range (left) to now (right). A dot grows with the work on its
 * note, and its color says who did it. Areas that got nothing come last.
 */

const WHO: { value: Who; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'you', label: 'You' },
  { value: 'agents', label: 'Agents' },
]
const DAYS = [
  { value: 7, label: '7 days' },
  { value: 14, label: '2 weeks' },
  { value: 30, label: '30 days' },
] as const
type Days = (typeof DAYS)[number]['value']

interface Sources {
  touches: Touch[]
  spans: Span[]
}

/** The agents' writes in the vault's log, the person's saves here, and agent sessions on desktop */
async function readSources(store: Store, since: number): Promise<Sources> {
  const v = store.state.vault
  if (!v) return { touches: [], spans: [] }
  const touches: Touch[] = []
  for (const w of await readAgentLog(v.fs)) {
    const at = Date.parse(w.at)
    if (at >= since) touches.push({ path: w.path, at, by: 'agent', agent: w.agent || undefined })
  }
  for (const m of store.ownEdits.all()) if (m.at >= since) touches.push({ path: m.path, at: m.at, by: 'you' })
  const spans: Span[] = []
  // Agent sessions, only once the person has opened them, and only notes in this vault's folder
  const bridge = store.platform.sessions
  const root = store.state.vaultLocation.replace(/[\\/]+$/, '')
  if (bridge && root && store.features.on('sessions') && store.platform.settings.get('sessions:used', false)) {
    const list = await bridge.list({ limit: 300 }).catch(() => [])
    const prefix = `${root}/`.replace(/\\/g, '/')
    for (const s of list) {
      if (s.updated < since) continue
      for (const f of s.files) {
        const abs = f.path.replace(/\\/g, '/')
        if (!abs.startsWith(prefix) || !/\.md$/i.test(abs)) continue
        spans.push({ path: abs.slice(prefix.length), from: s.started, to: s.updated, agent: TOOL_NAMES[s.tool] ?? s.tool })
      }
    }
  }
  return { touches, spans }
}

const TOOL_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok', agy: 'Antigravity' }

const dateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** "Today", "Yesterday", "Dec 8" */
function dayName(day: number, now: number): string {
  const d = new Date(day).toDateString()
  const t = new Date(now)
  if (d === t.toDateString()) return 'Today'
  t.setDate(t.getDate() - 1)
  if (d === t.toDateString()) return 'Yesterday'
  return dateFmt.format(day)
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)

/** What a dot says to a screen reader and in its tooltip: "Pricing, Dec 8: you twice, codex once" */
export function dotLabel(n: DotNote, now: number): string {
  const by: string[] = []
  if (n.you) by.push(`you ${times(n.you)}`)
  if (n.agents) by.push(`${n.agentNames.length ? n.agentNames.join(', ') : 'agents'} ${times(n.agents)}`)
  return `${n.title}, ${dayName(n.day, now)}: ${by.join(', ')}`
}

/** A dot's width by its half hours that day: 1, 2, 3 to 4, 5 and more */
const SIZES = [8, 12, 16, 16, 20]

/** "1 note", "4 notes": different notes in a row, not dots */
const notesIn = (dots: readonly DotNote[]) => {
  const n = new Set(dots.map((d) => d.path)).size
  return n === 1 ? '1 note' : `${n} notes`
}

/** Up or down from the line, in px: dots on the same day step aside so none hides another */
const LANES = [0, -7, 7, -14, 14]
function lanes(dots: readonly DotNote[]): number[] {
  const seen = new Map<number, number>()
  return dots.map((d) => {
    const k = seen.get(d.day) ?? 0
    seen.set(d.day, k + 1)
    return LANES[k % LANES.length]!
  })
}

/** Arrow keys move along a row's dots, so a row is one stop for Tab */
function rowKeys(e: KeyboardEvent<HTMLDivElement>) {
  const dots = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.h-attn-dot')]
  const i = dots.indexOf(document.activeElement as HTMLButtonElement)
  if (i < 0) return
  const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? dots.length - 1 : null
  if (next === null) return
  e.preventDefault()
  const to = dots[Math.max(0, Math.min(dots.length - 1, next))]!
  for (const d of dots) d.tabIndex = d === to ? 0 : -1
  to.focus()
}

export function AttentionPanel({ store }: { store: Store }) {
  const settings = store.platform.settings
  const [who, setWhoState] = useState<Who>(() => {
    const w = settings.get<string>('attention:who', 'all')
    return w === 'you' || w === 'agents' ? w : 'all'
  })
  const [days, setDaysState] = useState<Days>(() => {
    const d = settings.get<number>('attention:days', 7)
    return d === 14 || d === 30 ? d : 7
  })
  const setWho = (w: Who) => {
    setWhoState(w)
    settings.set('attention:who', w)
  }
  const setDays = (d: Days) => {
    setDaysState(d)
    settings.set('attention:days', d)
  }
  // Read again when notes change. The longest range is read once, so switching ranges is instant
  const version = useSyncExternalStore(store.subscribe, () => store.state.indexVersion)
  const vault = useSyncExternalStore(store.subscribe, () => store.state.vault)
  const [sources, setSources] = useState<{ vault: unknown; notes: MapNote[]; now: number; data: Sources } | null>(null)
  // The first read goes at once, later ones wait for a burst of saves to end
  const first = useRef(true)
  useEffect(() => {
    if (!vault) return
    let live = true
    const t = setTimeout(
      () => {
        const now = Date.now()
        const notes = vault.allNotes().map((n) => ({ path: n.path, title: n.title, frontmatter: n.frontmatter, mtime: n.mtime }))
        void readSources(store, now - 31 * 86_400_000).then(
          (data) => live && setSources({ vault, notes, now, data }),
          () => {},
        )
      },
      first.current ? 0 : 400,
    )
    first.current = false
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [store, vault, version])

  const map: AttentionMap | null = useMemo(
    () => (sources && sources.vault === vault ? buildMap({ notes: sources.notes, ...sources.data, now: sources.now, days, who }) : null),
    [vault, sources, days, who],
  )

  return (
    <div className="h-attn">
      <div className="h-attn-controls">
        <Segmented label="Whose work" value={who} options={WHO} onChange={setWho} />
        <Select label="Range" size="sm" value={days} options={DAYS} onChange={setDays} />
      </div>
      {/* Space kept while the first read is out, so nothing moves when it lands */}
      <p className="h-attn-summary" aria-live="polite">
        {map?.summary ?? ''}
      </p>
      {map && <AreaRows map={map} who={who} days={days} store={store} />}
    </div>
  )
}

function AreaRows({ map, who, days, store }: { map: AttentionMap; who: Who; days: number; store: Store }) {
  const span = Math.max(1, map.now - map.from)
  const empty = !map.areas.length
  const offsets = new Map<readonly DotNote[], number[]>()
  // Where each day starts along the line, so a dot's day can be read
  const ticks = Array.from({ length: days - 1 }, (_, i) => (new Date(map.from).setDate(new Date(map.from).getDate() + i + 1) - map.from) / span)
  return (
    <>
      {!empty && (
        <div className="h-attn-key" aria-hidden>
          {who !== 'agents' && (
            <span>
              <i className="h-attn-swatch you" />
              You
            </span>
          )}
          {who !== 'you' && (
            <span>
              <i className="h-attn-swatch agents" />
              Agents
            </span>
          )}
          {who === 'all' && (
            <span>
              <i className="h-attn-swatch both" />
              Both
            </span>
          )}
          <span className="h-attn-size">Bigger dots, more time</span>
        </div>
      )}
      {!empty && (
        <div className="h-attn-axis" aria-hidden>
          <span>{dateFmt.format(map.from)}</span>
          <span>{dateFmt.format(map.from + Math.floor(days / 2) * 86_400_000)}</span>
          <span>Today</span>
        </div>
      )}
      {!empty && (
        <ul className="h-attn-areas">
          {map.areas.map((a) => (
            <li key={a.name} className="h-attn-area">
              <div className="h-attn-head">
                <span className="h-attn-name">{a.name}</span>
                <span className="h-attn-share">
                  {notesIn(a.notes)} · {Math.round(a.share * 100)}%
                </span>
              </div>
              <div className="h-attn-track" role="toolbar" tabIndex={-1} aria-label={`${a.name}, ${Math.round(a.share * 100)}% of the work`} onKeyDown={rowKeys}>
                {ticks.map((t) => (
                  <span key={t} className="h-attn-tick" aria-hidden style={{ '--x': t } as CSSProperties} />
                ))}
                {a.notes.map((n, i, all) => {
                  const offset = (offsets.get(all) ?? offsets.set(all, lanes(all)).get(all)!)[i]!
                  const size = SIZES[Math.min(n.score, SIZES.length) - 1]!
                  const kind = n.you && n.agents ? 'both' : n.agents ? 'agents' : 'you'
                  const x = Math.max(0, Math.min(1, (n.last - map.from) / span))
                  const label = dotLabel(n, map.now)
                  return (
                    <button
                      key={`${n.path}:${n.day}`}
                      type="button"
                      className={`h-attn-dot ${kind}`}
                      tabIndex={i === a.notes.length - 1 ? 0 : -1}
                      aria-label={label}
                      data-tip={label}
                      style={{ '--x': x, '--y': `${offset}px`, '--d': `${size}px` } as CSSProperties}
                      onClick={() => store.open(n.path)}
                    />
                  )
                })}
              </div>
            </li>
          ))}
        </ul>
      )}
      {map.quiet.length > 0 && (
        <div className="h-attn-quiet">
          <p className="h-attn-quiet-label">
            {who === 'agents' ? 'Agents left alone' : `Untouched in ${days === 7 ? 'the last 7 days' : days % 7 === 0 ? `the last ${days / 7} weeks` : `the last ${days} days`}`}
          </p>
          <ul>
            {map.quiet.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
