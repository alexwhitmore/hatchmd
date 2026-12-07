import { chartData, displayName } from '@hatch/bases'
import { useMemo } from 'react'
import { Icon } from '../Icon.tsx'
import type { ResultsProps } from './cells.tsx'

/** The chart view. Part of BasesView.tsx. */

const SHORT_DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
/** Dates along the bottom read Nov 29, not 2026-11-29 */
const axisLabel = (label: string) => (/^\d{4}-\d{2}-\d{2}$/.test(label) ? SHORT_DAY.format(new Date(`${label}T00:00`)) : label.length > 14 ? `${label.slice(0, 13)}…` : label)
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2, useGrouping: false })

export function Chart({ doc, result }: ResultsProps) {
  const c = result.view.chart
  const data = useMemo(() => chartData(result.rows, c), [result, c])
  if (!c.x) {
    return (
      <div className="h-base-empty">
        <Icon name="chart" size={20} />
        <p>Pick what to chart in Edit view.</p>
      </div>
    )
  }
  const what = c.y ? `${{ sum: 'Total', average: 'Average', min: 'Smallest', max: 'Largest', count: 'Count of' }[c.aggregate]} ${displayName(doc, c.y)}` : 'Number of notes'
  const title = c.title ?? `${what} by ${displayName(doc, c.x)}`
  // Where the scale starts: 0, or the view's own start (1 for a 1 to 5 score) when that's below every value
  const lo = c.min !== null && data.every((d) => d.value >= c.min!) ? c.min : 0
  // Round the top of the scale up to a tidy number, so the lines fall on whole steps
  const top = Math.max(lo + 1, ...data.map((d) => d.value))
  const mag = 10 ** Math.floor(Math.log10(top - lo))
  const whole = data.every((d) => Number.isInteger(d.value))
  // Small whole numbers (a 1 to 5 score, a few notes), and averages of them, step by 1 or 2, never 1.25
  const small = Number.isInteger(lo) && top - lo <= 10 && (whole || top - lo >= 3)
  const span = Math.ceil(top - lo)
  const max =
    lo + (small ? (span <= 6 ? span : Math.ceil(span / 2) * 2) : ([1, 2, 2.5, 4, 5, 10].map((m) => m * mag).find((m) => m >= top - lo && (Number.isInteger(m / 4) || m < 4 || !whole)) ?? top - lo))
  const at = (v: number) => (Math.min(max, Math.max(lo, v)) - lo) / (max - lo)
  const table = (
    <table className="h-visually-hidden">
      <caption>{title}</caption>
      <thead>
        <tr>
          <th scope="col">{displayName(doc, c.x)}</th>
          <th scope="col">{what}</th>
        </tr>
      </thead>
      <tbody>
        {data.map((d) => (
          <tr key={d.label}>
            <th scope="row">{d.label}</th>
            <td>{fmt(d.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
  if (c.kind === 'hbar') {
    return (
      <figure className="h-base-chart">
        <figcaption>{title}</figcaption>
        <div className="h-base-hbars" aria-hidden="true">
          {data.map((d) => (
            <div key={d.label} className="h-base-hbar">
              <span className="h-base-hbar-label">{d.label}</span>
              <span className="h-base-hbar-track">
                <span className="h-base-hbar-fill" style={{ width: `${at(d.value) * 100}%` }} />
              </span>
              <span className="h-base-hbar-value">{fmt(d.value)}</span>
            </div>
          ))}
        </div>
        {table}
      </figure>
    )
  }
  // Vertical bars or a line, drawn in a fixed box that scales to the width
  const W = 720
  const H = 300
  const pad = { l: 44, r: 12, t: 16, b: 56 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const step = iw / Math.max(1, data.length)
  const barW = Math.min(step * 0.7, 56)
  const y = (v: number) => pad.t + ih - at(v) * ih
  const by = max - lo > 6 ? 2 : 1
  const ticks = small ? Array.from({ length: (max - lo) / by + 1 }, (_, i) => lo + i * by) : [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (max - lo) * f)
  const every = Math.ceil(data.length / 12)
  return (
    <figure className="h-base-chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}. The table below has the numbers.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="h-base-grid" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="h-base-axis">
              {fmt(t)}
            </text>
          </g>
        ))}
        {c.kind === 'line' ? (
          <>
            <polyline className="h-base-line" points={data.map((d, i) => `${pad.l + step * (i + 0.5)},${y(d.value)}`).join(' ')} />
            {data.map((d, i) => (
              <circle key={d.label} className="h-base-dot" cx={pad.l + step * (i + 0.5)} cy={y(d.value)} r={3.5}>
                <title>{`${d.label}: ${fmt(d.value)}`}</title>
              </circle>
            ))}
          </>
        ) : (
          data.map((d, i) => (
            <rect key={d.label} className="h-base-chart-bar" x={pad.l + step * (i + 0.5) - barW / 2} width={barW} y={y(d.value)} height={pad.t + ih - y(d.value)} rx={3}>
              <title>{`${d.label}: ${fmt(d.value)}`}</title>
            </rect>
          ))
        )}
        {data.map((d, i) =>
          i % every ? null : (
            <text key={d.label} x={pad.l + step * (i + 0.5)} y={H - pad.b + 18} textAnchor="middle" className="h-base-axis">
              {axisLabel(d.label)}
            </text>
          ),
        )}
      </svg>
      {table}
    </figure>
  )
}
