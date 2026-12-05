import { useState, useSyncExternalStore } from 'react'
import type { HatchPlugin } from '@hatch/plugin-api'
import { TAG_COLORS } from '@hatch/theme'
import { createRoot } from 'react-dom/client'
import type { Store } from './store.ts'
import { tagAttrs, tagColorOf } from './tagColors.ts'
import { TagMenu } from './tagColorPicker.tsx'

/** Every tag with its count. Each one can be given a color. */
function TagsPanel({ store }: { store: Store }) {
  const vault = useSyncExternalStore(store.subscribe, () => store.state.vault)
  useSyncExternalStore(store.subscribe, () => store.state.indexVersion)
  const colors = useSyncExternalStore(store.tagColors.subscribe, () => store.tagColors.colors)
  const [picking, setPicking] = useState<{ tag: string; anchor: HTMLElement } | null>(null)

  const tags = vault ? [...vault.tags()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) : []
  if (!tags.length) return <p className="h-panel-empty">No tags yet</p>

  return (
    <>
      <ul className="h-tag-cloud">
        {tags.map(([tag, n]) => {
          const shown = tagColorOf(colors, tag)
          const name = TAG_COLORS.find((c) => c.id === shown)?.label ?? 'Default'
          return (
            <li key={tag} className="h-tag-line" {...tagAttrs(tag)}>
              <button type="button" className="h-tag-row" aria-label={`#${tag} ${n} ${n === 1 ? 'note' : 'notes'}`} onClick={() => store.openPalette(`#${tag}`)}>
                <span className="h-tag-name">#{tag}</span>
                <span className="h-tag-count">{n}</span>
              </button>
              <button
                type="button"
                className="h-icon-btn sm h-tag-color"
                aria-label={`Color for ${tag}: ${name}`}
                data-tip="Change color"
                aria-haspopup="dialog"
                aria-expanded={picking?.tag === tag}
                onClick={(e) => setPicking(picking?.tag === tag ? null : { tag, anchor: e.currentTarget })}
              >
                <span className="h-tag-dot" aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
      {picking && <TagMenu store={store} tag={picking.tag} anchor={picking.anchor} onClose={() => setPicking(null)} />}
    </>
  )
}

/** The Tags panel. Takes the place of the plain built-in one, adding colors. */
export function tagsPanelPlugin(store: Store): HatchPlugin {
  return {
    manifest: {
      id: 'tags',
      name: 'Tags',
      version: '1.0.0',
      description: 'Every tag in the vault, with counts. Click one to search, or give it a color. Right-click a tag anywhere to change its color.',
      permissions: ['ui', 'vault:read'],
      icon: 'hash',
      builtin: true,
    },
    activate(ctx) {
      ctx.ui!.addPanel({
        id: 'tags',
        title: 'Tags',
        icon: 'hash',
        render: (el) => {
          // A box of its own, so the host can clear the slot while the root unmounts a moment later
          const box = document.createElement('div')
          el.append(box)
          const root = createRoot(box)
          root.render(<TagsPanel store={store} />)
          return () => void setTimeout(() => root.unmount())
        },
      })
    },
  }
}
