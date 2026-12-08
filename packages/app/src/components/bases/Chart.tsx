import { chartData, displayName } from '@hatch/bases'
import { axisTexts, BASES_CHART_BUCKETS, dateLabels, labelWidth } from '@hatch/blocks'
import { useMemo } from 'react'
import { Icon } from '../Icon.tsx'
import type { ResultsProps } from './cells.tsx'

/** The chart view. Part of BasesView.tsx. */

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
  // Dates read Dec 1 along the bottom, and Dec 1, 2026 in the table and tooltips
  const { axis: axisLabels, full } = dateLabels(data.map((d) => d.label))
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
        {data.map((d, i) => (
          <tr key={d.label}>
            <th scope="row">{full[i]}</th>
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
          {data.map((d, i) => (
            <div key={d.label} className="h-base-hbar">
              <span className="h-base-hbar-label">{full[i]}</span>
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
  const by = max - lo > 6 ? 2 : 1
  const ticks = small ? Array.from({ length: (max - lo) / by + 1 }, (_, i) => lo + i * by) : [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (max - lo) * f)
  const W = 720
  const H = 300
  // The biggest the words get (on a phone): the gutter fits the widest number, the right edge the last label's second half
  const big = Math.max(...BASES_CHART_BUCKETS.map((b) => b.size))
  const shown = axisLabels.map((l) => (l.length > 14 ? `${l.slice(0, 13)}…` : l))
  const l = Math.ceil(Math.max(44, 10 + Math.max(...ticks.map((t) => labelWidth(fmt(t), big)))))
  const r = Math.ceil(Math.max(12, Math.min(W / 6, labelWidth(shown.at(-1) ?? '', big) / 2 - (W - l) / Math.max(1, data.length) / 2 + 6)))
  const pad = { l, r, t: 16, b: 56 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const step = iw / Math.max(1, data.length)
  const barW = Math.min(step * 0.7, 56)
  const y = (v: number) => pad.t + ih - at(v) * ih
  // Dates that wouldn't fit side by side step aside at that width, counted from the newest. Names are cut to fit (axisLabels.ts in @hatch/blocks)
  const texts = axisTexts(shown, BASES_CHART_BUCKETS, () => step)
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
                <title>{`${full[i]}: ${fmt(d.value)}`}</title>
              </circle>
            ))}
          </>
        ) : (
          data.map((d, i) => (
            <rect key={d.label} className="h-base-chart-bar" x={pad.l + step * (i + 0.5) - barW / 2} width={barW} y={y(d.value)} height={pad.t + ih - y(d.value)} rx={3}>
              <title>{`${full[i]}: ${fmt(d.value)}`}</title>
            </rect>
          ))
        )}
        {data.map((d, i) =>
          texts[i]!.map((v) => (
            <text key={`${d.label}\n${v.text}`} x={pad.l + step * (i + 0.5)} y={pad.t + ih + 8 + big * 0.8} textAnchor="middle" className={`h-base-axis h-base-xl${v.cls}`} data-hb-x={i}>
              {v.text}
            </text>
          )),
        )}
      </svg>
      {table}
    </figure>
  )
}
