import { type httpSites, RemoteError, type RemoteSite, type SiteStats } from '@hatch/publish'
import { useEffect, useId, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { Button, Segmented } from './ui.tsx'

type Sites = ReturnType<typeof httpSites>
type Range = '7' | '30' | '90'

/** The feature's title in the server's plan list */
const FEATURE = 'Site analytics'
/** The last numbers seen, per account, site and range, so the section shows at once next time */
const CACHE_KEY = 'sites:stats'
/** Site and range pairs kept, the most recent first */
const CACHE_SIZE = 12

const fmt = new Intl.NumberFormat()
const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' })

/**
 * Who visits a site: views, visitors, top pages and where people came from.
 * Counted on the server with no cookies and no script on the site.
 */
export function SiteStatsSettings({ sites, site }: { sites: Sites; site: RemoteSite }) {
  const store = useStore()
  const billing = useAppState((s) => s.account.user?.billing)
  const current = billing?.plans.find((p) => p.id === billing.plan)
  const offer = billing && !current?.features.includes(FEATURE) ? billing.plans.filter((p) => p.features.includes(FEATURE)).toSorted((a, b) => a.price - b.price)[0] : undefined
  const [range, setRange] = useState<Range>('30')
  const key = `${site.id}:${range}`
  // Kept per account, so someone else signing in on this device never sees them
  const cacheKey = `${CACHE_KEY}:${useAppState((s) => s.account.user?.id) ?? ''}`
  const [stats, setStats] = useState<Record<string, SiteStats>>(() => store.platform.settings.get<Record<string, SiteStats>>(cacheKey, {}))
  const [error, setError] = useState<string | null>(null)
  const ids = { h: useId() }

  useEffect(() => {
    let live = !offer
    const load = async () => {
      try {
        const s = await sites.stats(site.id, Number(range))
        if (!live) return
        setError(null)
        setStats((all) => {
          const next = Object.fromEntries([[key, s] as const, ...Object.entries(all).filter(([k]) => k !== key)].slice(0, CACHE_SIZE))
          store.platform.settings.set(cacheKey, next)
          return next
        })
      } catch (e) {
        if (live && !(e instanceof RemoteError && e.code === 'plan')) setError(e instanceof Error ? e.message : String(e))
      }
    }
    if (live) void load()
    return () => {
      live = false
    }
  }, [sites, site.id, range, key, offer, store, cacheKey])

  // A range not seen before keeps the last numbers on screen, faded, until its own arrive
  // (the cache is most recent first, so that's this site's first entry)
  const fresh = stats[key]
  const s = fresh ?? Object.entries(stats).find(([k]) => k.startsWith(`${site.id}:`))?.[1]
  return (
    <section className="h-publish-section" id="h-publish-stats" aria-labelledby={ids.h}>
      <div className="h-publish-row">
        <h3 id={ids.h}>Visitors</h3>
        {!offer && (
          <Segmented<Range>
            label="Time range"
            value={range}
            onChange={setRange}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
            ]}
          />
        )}
      </div>
      {offer ? (
        <>
          <p className="h-help">See how many people visit, which pages they read and where they came from. Counted without cookies. Site analytics come with {offer.title}.</p>
          <div className="h-row-actions">
            <Button onClick={() => store.openSettings('plan')}>See plans</Button>
          </div>
        </>
      ) : s ? (
        <>
          <div className={`h-stats-body${fresh ? '' : ' is-stale'}`} aria-busy={!fresh}>
            <dl className="h-stats-totals">
              <div>
                <dt>Visits</dt>
                <dd>{fmt.format(s.totals.visitors)}</dd>
              </div>
              <div>
                <dt>Page views</dt>
                <dd>{fmt.format(s.totals.views)}</dd>
              </div>
            </dl>
            <VisitorsChart days={s.days} />
            <div className="h-publish-two">
              <TopList title="Top pages" rows={s.pages.map((p) => ({ label: p.path, value: p.views }))} empty="No visits yet." />
              <TopList title="Where visitors came from" rows={s.referrers.map((r) => ({ label: r.host, value: r.views }))} empty="Nobody came from another site yet." />
            </div>
            {!!s.forms?.length && <FormsTable forms={s.forms} />}
          </div>
          <p className="h-help">Counted on the server, without cookies or scripts. A visit is one person on one day. Days are in UTC. Bots and link previews are left out.</p>
        </>
      ) : null}
      {error && (
        <p className="h-form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/** Visitors per day as bars, with the numbers in a table for screen readers */
function VisitorsChart({ days }: { days: SiteStats['days'] }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...days.map((d) => d.visitors))
  // A round top for the axis, so the label reads as a number people use
  const step = 10 ** Math.floor(Math.log10(max))
  const top = Math.max(1, Math.ceil(max / step) * step)
  const W = 560
  const H = 120
  const gap = 2
  // Each day gets an equal slot. Bars stay thin on short ranges, centered in their slot.
  const slot = W / days.length
  const bw = Math.max(1, Math.min(slot - gap, 28))
  const shown = hover === null ? null : days[hover]
  return (
    <figure className="h-stats-chart" aria-label="Visits per day">
      <div className="h-stats-chart-head" aria-hidden="true">
        <span>{fmt.format(top)}</span>
        <span className="h-stats-chart-tip">{shown ? tip(shown) : ''}</span>
      </div>
      {/* A slider over the days: arrow keys step through them as the pointer does, and the day's numbers are read out */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="slider"
        aria-label="Day"
        aria-valuemin={0}
        aria-valuemax={days.length - 1}
        aria-valuenow={hover ?? days.length - 1}
        aria-valuetext={tip(days[hover ?? days.length - 1]!)}
        tabIndex={0}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover((h) => h ?? days.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const move = { ArrowLeft: -1, ArrowRight: 1, Home: -days.length, End: days.length }[e.key]
          if (move === undefined) return
          e.preventDefault()
          setHover((h) => Math.min(days.length - 1, Math.max(0, (h ?? days.length - 1) + move)))
        }}
      >
        <line x1="0" x2={W} y1={0.5} y2={0.5} className="h-stats-grid" />
        <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="h-stats-axis" />
        {days.map((d, i) => {
          const h = d.visitors ? Math.max(2, (d.visitors / top) * (H - 1)) : 0
          const x = i * slot + (slot - bw) / 2
          return (
            <g key={d.day} onPointerEnter={() => setHover(i)}>
              {/* The whole column is the target, not just the bar */}
              <rect x={i * slot} y={0} width={slot} height={H} className="h-stats-hit" />
              {h > 0 && <path d={bar(x, H - 1, bw, h)} className={`h-stats-bar${hover === i ? ' is-hover' : ''}`} />}
            </g>
          )
        })}
      </svg>
      <div className="h-stats-chart-foot" aria-hidden="true">
        <span>{dayLabel(days[0]!.day, { month: 'short', day: 'numeric' })}</span>
        <span>{dayLabel(days.at(-1)!.day, { month: 'short', day: 'numeric' })}</span>
      </div>
      <table className="sr-only">
        <caption>Visits per day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Visitors</th>
            <th scope="col">Page views</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <th scope="row">{dayLabel(d.day, { month: 'long', day: 'numeric' })}</th>
              <td>{d.visitors}</td>
              <td>{d.views}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

/** One day's numbers in words */
const tip = (d: SiteStats['days'][number]) =>
  `${dayLabel(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}: ${fmt.format(d.visitors)} ${d.visitors === 1 ? 'visit' : 'visits'}, ${fmt.format(d.views)} ${d.views === 1 ? 'view' : 'views'}`

/** A bar standing on the baseline, its top corners rounded */
function bar(x: number, base: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h)
  return `M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + w - r}Q${x + w},${base - h} ${x + w},${base - h + r}V${base}Z`
}

const pct = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })

/** Each form: how many saw it, how many sent it, and the share who did */
function FormsTable({ forms }: { forms: NonNullable<SiteStats['forms']> }) {
  return (
    <div className="h-stats-top">
      <h4>Forms</h4>
      <table className="h-stats-forms">
        <thead>
          <tr>
            <th scope="col">Form</th>
            <th scope="col">Views</th>
            <th scope="col">Responses</th>
            <th scope="col">Rate</th>
          </tr>
        </thead>
        <tbody>
          {forms.map((f) => (
            <tr key={f.id}>
              <th scope="row">{f.title || f.id}</th>
              <td>{fmt.format(f.views)}</td>
              <td>{fmt.format(f.responses)}</td>
              {/* More responses than views happens (a page cached by the browser isn't counted twice), so it stops at 100% */}
              <td>{f.views ? pct.format(Math.min(1, f.responses / f.views)) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TopList({ title, rows, empty }: { title: string; rows: { label: string; value: number }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className="h-stats-top">
      <h4>{title}</h4>
      {rows.length ? (
        <ol>
          {rows.map((r) => (
            <li key={r.label}>
              <span className="h-stats-top-fill" style={{ width: `${(r.value / max) * 100}%` }} aria-hidden="true" />
              <span className="h-stats-top-label">{r.label}</span>
              <span className="h-stats-top-value">{fmt.format(r.value)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="h-help">{empty}</p>
      )}
    </div>
  )
}
