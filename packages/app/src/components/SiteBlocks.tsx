import { blockChoices, type BlockChoice, BLOCK_PARTS, fieldValue, type SiteConfig, type SiteStyle, STYLE_FIELDS, type StyleField } from '@hatch/publish'
import type { Vault } from '@hatch/vault'
import { useEffect, useState } from 'react'
import { pluginSite } from '../pluginSite.ts'
import { useStore } from '../store.ts'
import { Button } from './ui.tsx'

type Own = Partial<SiteStyle>
type Update = (patch: Partial<SiteConfig>) => void
type Part = (typeof BLOCK_PARTS)[number]

/**
 * The Blocks tab of the Look panel: each part of a page that comes in several
 * versions (the header, post lists, On this page, Older and Newer, the footer),
 * shown as small sketches to pick from. Blocks a component can stand in for also
 * list the vault's own components made with `part:` and those plugins bring, so a
 * block someone made swaps in like a built-in one (site.json's `parts`).
 */
export function SiteBlocks({ config, s, own, save, update, vault }: { config: SiteConfig; s: SiteStyle; own: Own; save(next: Own): void; update: Update; vault: Vault }) {
  const store = useStore()
  const [choices, setChoices] = useState<BlockChoice[]>([])
  // The plugins' components as text, so the list is read again only when they change
  const pluginKey = JSON.stringify(pluginSite(store.plugins).components)
  // Read again whenever the vault's components or the plugins' change
  const componentFiles = vault
    .entries()
    .filter((e) => e.path.startsWith('.hatch/components/'))
    .map((e) => `${e.path}:${e.mtime}`)
    .join()
  useEffect(() => {
    let live = true
    void blockChoices(vault, JSON.parse(pluginKey) as { name: string; source: string }[]).then((list) => live && setChoices(list))
    return () => {
      live = false
    }
  }, [vault, componentFiles, pluginKey])
  const parts = config.parts ?? {}
  const setParts = (next: SiteConfig['parts'], style: Own = own) => {
    const kept = Object.fromEntries(Object.entries(next ?? {}).filter(([, v]) => v !== undefined))
    update({ parts: Object.keys(kept).length ? kept : undefined, style: Object.keys(style).length ? style : undefined })
  }
  const fields = STYLE_FIELDS.filter((f) => f.group === 'Blocks')
  return (
    <div className="h-publish-look-fields h-publish-blocks">
      <p className="h-help">Each part of a page comes in several versions. Pick one and the preview swaps it. Components you make with “part:” show here too.</p>
      {fields.map((f) => {
        const key = f.key as keyof SiteStyle
        const part = (BLOCK_PARTS as readonly string[]).includes(f.key) ? (f.key as Part) : null
        const mine = part ? choices.filter((c) => c.part === part) : []
        const named = part ? parts[part] : undefined
        // The site draws whatever parts names, so a name not (yet) among the choices still counts as picked
        const swapped = typeof named === 'string' && named.trim() ? named.trim() : null
        const missing = swapped && !mine.some((c) => c.name === swapped) ? swapped : null
        const pickBuiltIn = (v: string) => {
          const style = { ...own, [key]: v }
          if (part && parts[part] !== undefined) setParts({ ...parts, [part]: undefined }, style)
          else save(style)
        }
        const changed = own[key] !== undefined || (part && parts[part] !== undefined)
        return (
          <section key={f.key} className="h-publish-block" aria-label={f.label}>
            <div className="h-publish-field-head">
              <h4 className="h-publish-look-part">{f.label}</h4>
              {changed && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-publish-reset"
                  onClick={() => {
                    const { [key]: _, ...rest } = own
                    setParts(part ? { ...parts, [part]: undefined } : parts, rest)
                  }}
                >
                  Template’s
                </Button>
              )}
            </div>
            <ul className="h-publish-block-choices">
              {Object.entries(f.choices ?? {}).map(([v, label]) => (
                <li key={v}>
                  <button type="button" className="h-gallery-card h-publish-block-choice" aria-pressed={!swapped && String(fieldValue(s, f)) === v} onClick={() => pickBuiltIn(v)}>
                    <BlockSketch field={f} variant={v} />
                    <span className="h-publish-block-name">{label}</span>
                  </button>
                </li>
              ))}
              {part &&
                [...mine, ...(missing ? [{ part, name: missing, title: missing, help: '', glyph: '?', plugin: false, missing: true }] : [])].map((c) => (
                  <li key={c.name}>
                    <button
                      type="button"
                      className="h-gallery-card h-publish-block-choice"
                      aria-pressed={swapped === c.name}
                      data-tip={c.help || undefined}
                      onClick={() => setParts({ ...parts, [part]: c.name })}
                    >
                      <span className="h-publish-block-sketch is-own" aria-hidden="true">
                        {c.glyph}
                      </span>
                      <span className="h-publish-block-name">{c.title}</span>
                      <span className="h-publish-block-from">{'missing' in c ? 'Not a component with this part' : c.plugin ? 'From a plugin' : 'Your component'}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/** [x, y, width, height, how strong (0 to 1), corner] in a 72 by 44 box */
type Bar = [number, number, number, number, number, number?]
/** Outlined boxes: [x, y, width, height] */
type Box = [number, number, number, number]

const text = (x: number, y: number, w: number, o = 0.35): Bar => [x, y, w, 2.5, o, 1.25]
const column = (x = 22, w = 28, from = 10, rows = 5): Bar[] => Array.from({ length: rows }, (_, i) => text(x, from + i * 6, i % 3 === 2 ? w * 0.7 : w, 0.22))

/** A small drawing of each block's versions, so a pick can be made by eye */
const SKETCHES: Record<string, Record<string, { bars: Bar[]; boxes?: Box[]; lines?: Box[] }>> = {
  header: {
    bar: { bars: [[0, 0, 72, 10, 0.08, 0], text(6, 4, 14, 0.6), text(46, 4, 8), text(58, 4, 8), ...column(18, 36, 18, 4)], lines: [[0, 10, 72, 0]] },
    plain: { bars: [text(6, 6, 14, 0.6), text(46, 6, 8), text(58, 6, 8), ...column(18, 36, 18, 4)] },
    stacked: { bars: [text(18, 5, 16, 0.6), text(18, 10, 24, 0.25), ...column(18, 36, 20, 4)] },
    none: { bars: [text(18, 6, 22, 0.6), ...column(18, 36, 14, 5)] },
  },
  posts: {
    list: { bars: [0, 1, 2].flatMap((i): Bar[] => [text(10, 6 + i * 13, 30, 0.6), text(52, 6 + i * 13, 10, 0.25), text(10, 11 + i * 13, 40, 0.2)]) },
    stacked: { bars: [0, 1, 2].flatMap((i): Bar[] => [text(10, 6 + i * 13, 26, 0.6), text(10, 11 + i * 13, 48, 0.2)]) },
    rows: { bars: [0, 1, 2, 3, 4].flatMap((i): Bar[] => [text(10, 6 + i * 8, 34, 0.55), text(52, 6 + i * 8, 10, 0.25)]), lines: [1, 2, 3, 4].map((i): Box => [10, 4 + i * 8, 52, 0]) },
    years: { bars: [text(8, 6, 8, 0.3), text(22, 6, 30, 0.55), text(22, 13, 24, 0.55), text(8, 24, 8, 0.3), text(22, 24, 34, 0.55), text(22, 31, 28, 0.55)] },
    table: {
      bars: [text(8, 6, 14, 0.3), text(48, 6, 14, 0.3), ...[0, 1, 2, 3].flatMap((i): Bar[] => [text(8, 15 + i * 7, 30, 0.55), text(48, 15 + i * 7, 14, 0.25)])],
      lines: [
        [8, 11, 56, 0],
        [8, 18, 56, 0],
        [8, 25, 56, 0],
        [8, 32, 56, 0],
      ],
    },
    columns: { bars: [0, 1, 2].flatMap((i): Bar[] => [text(8, 6 + i * 13, 12, 0.25), text(26, 6 + i * 13, 30, 0.6), text(26, 11 + i * 13, 36, 0.2)]) },
    grid: {
      bars: [0, 1].flatMap((c) => [0, 1].flatMap((r): Bar[] => [[8 + c * 29, 4 + r * 19, 27, 8, 0.1, 2], text(11 + c * 29, 14 + r * 19, 16, 0.55)])),
      boxes: [0, 1].flatMap((c) => [0, 1].map((r): Box => [8 + c * 29, 4 + r * 19, 27, 17])),
    },
  },
  toc: {
    hide: { bars: [text(18, 6, 24, 0.6), ...column(18, 36, 13, 5)] },
    side: { bars: [text(10, 6, 22, 0.6), ...column(10, 32, 13, 5), text(52, 8, 12, 0.3), text(52, 13, 10, 0.5), text(55, 18, 9, 0.25), text(52, 23, 12, 0.25)], lines: [[50, 6, 0, 20]] },
    inline: { bars: [text(18, 5, 22, 0.6), text(21, 12, 14, 0.4), text(21, 16, 10, 0.25), text(21, 20, 12, 0.25), ...column(18, 36, 30, 2)], boxes: [[18, 9, 36, 15]] },
    float: { bars: [text(18, 6, 24, 0.6), ...column(18, 36, 13, 4), [24, 34, 24, 6, 0.12, 3], text(28, 35.75, 14, 0.5)], boxes: [[24, 34, 24, 6]] },
    rail: { bars: [text(14, 6, 24, 0.6), ...column(14, 36, 13, 5), [62, 12, 6, 1.5, 0.35], [62, 16, 6, 1.5, 0.7], [64, 20, 4, 1.5, 0.35], [62, 24, 6, 1.5, 0.35], [64, 28, 4, 1.5, 0.35]] },
  },
  pager: {
    cards: {
      bars: [...column(10, 52, 4, 3), text(13, 28, 10, 0.25), text(13, 32, 16, 0.55), text(46, 28, 10, 0.25), text(36, 32, 20, 0.55)],
      boxes: [
        [10, 24, 25, 14],
        [37, 24, 25, 14],
      ],
    },
    plain: { bars: [...column(10, 52, 4, 3), text(10, 27, 10, 0.25), text(10, 32, 18, 0.55), text(52, 27, 10, 0.25), text(44, 32, 18, 0.55)], lines: [[10, 23, 52, 0]] },
    hide: { bars: column(10, 52, 4, 4) },
  },
  footer: {
    bar: { bars: [...column(18, 36, 4, 4), text(8, 36, 16, 0.3), text(52, 36, 12, 0.3)], lines: [[0, 31, 72, 0]] },
    plain: { bars: [...column(18, 36, 4, 4), text(8, 36, 16, 0.3), text(52, 36, 12, 0.3)] },
  },
}

function BlockSketch({ field, variant }: { field: StyleField; variant: string }) {
  const sketch = SKETCHES[field.key]?.[variant]
  return (
    <svg className="h-publish-block-sketch" viewBox="0 0 72 44" aria-hidden="true">
      {sketch?.bars.map(([x, y, w, h, o, r], i) => (
        <rect key={`b${i}`} x={x} y={y} width={w} height={h} rx={r ?? 0} fill="currentColor" opacity={o} />
      ))}
      {sketch?.boxes?.map(([x, y, w, h], i) => (
        <rect key={`x${i}`} x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx={2} fill="none" stroke="currentColor" strokeOpacity={0.3} />
      ))}
      {sketch?.lines?.map(([x, y, w, h], i) => (
        <line key={`l${i}`} x1={x} y1={y + 0.5} x2={x + w} y2={y + h + 0.5} stroke="currentColor" strokeOpacity={0.25} />
      ))}
    </svg>
  )
}
