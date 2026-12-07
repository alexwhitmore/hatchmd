import { type BlockDef, type FrameLine, renderBlock, syncScrollers, wireMore, wireScrollers } from '@hatch/blocks'
import type { Vault } from '@hatch/vault'
import { useEffect, useRef, useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import { assetUrl, assetUrlNow } from '../../assets.ts'
import { Button } from '../ui.tsx'

// -- Your components ----------------------------------------------------------------------

const MAKE_COMPONENT_PROMPT = 'Make a component that '

export function OwnComponents() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  useAppState((s) => s.componentsVersion)
  const chat = useAppState((s) => s.features.ai)
  const list = store.ownComponents
  // Opened from the chat: that component comes into view
  useEffect(() => {
    const name = store.takeShownComponent()
    if (name) document.querySelector(`[data-component="${CSS.escape(name)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [store])
  return (
    <>
      <p className="h-settings-intro">
        Make blocks of your own, like a carousel or a pull quote, and use them in any note and on your published sites. Each one is a file in <code>.hatch/components/</code>.{' '}
        {chat && 'The quickest way to make one is to describe it to the chat.'}
      </p>
      {list.length > 0 && (
        <div className="h-plugin-list">
          {list.map((c) => {
            return (
              <div key={c.file} className="h-plugin-row" data-component={c.def?.name}>
                <span className="h-plugin-icon" aria-hidden>
                  {c.def?.glyph ?? '◇'}
                </span>
                <div className="h-plugin-text">
                  <div className="h-plugin-name">
                    {c.def?.title ?? c.file} {c.def && <span className="h-plugin-version">{c.def.name}</span>}
                  </div>
                  {c.def?.doc && <p className="h-setting-desc">{c.def.doc}</p>}
                  {c.error && (
                    <p className="h-plugin-error" role="alert">
                      {c.error}
                    </p>
                  )}
                  {c.error && c.frame && <CodeFrame lines={c.frame} />}
                  {c.error && chat && (
                    <div>
                      <Button
                        size="sm"
                        onClick={() => {
                          store.closeSettings()
                          store.ai.show(true, `Fix the component in ${c.file}. It says: ${c.error}`)
                        }}
                      >
                        Fix with the chat
                      </Button>
                    </div>
                  )}
                  {c.def && !c.error && vault && c.def.example.trim() && <ComponentPreview def={c.def} vault={vault} />}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <div className="h-settings-actions">
        {chat && (
          <Button
            variant="primary"
            onClick={() => {
              store.closeSettings()
              store.ai.show(true, MAKE_COMPONENT_PROMPT)
            }}
          >
            Make one with the chat
          </Button>
        )}
        <Button
          onClick={() => {
            if (!vault) return
            store.attempt(() => store.loadOwnComponents(vault), 'Components could not be reloaded.')
          }}
        >
          Reload components
        </Button>
      </div>
    </>
  )
}

/** The lines around a component's error, numbered, the bad one marked, like Vite's error overlay */
function CodeFrame({ lines }: { lines: FrameLine[] }) {
  const at = lines.find((l) => l.at)
  return (
    <pre className="h-code-frame" aria-label={at ? `Line ${at.n} and the lines around it` : 'The lines around the error'}>
      {lines.map((l) => (
        <span key={l.n} className="h-code-frame-line" data-at={l.at ? '' : undefined}>
          <span className="h-code-frame-n" aria-hidden>
            {l.n}
          </span>
          {l.text || ' '}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}

/** A component drawn with its own example, the way a note shows it */
function ComponentPreview({ def, vault }: { def: BlockDef; vault: Vault }) {
  const box = useRef<HTMLDivElement>(null)
  // Pictures not read yet are read, then it draws again with them
  const [, setLoaded] = useState(0)
  const missing: string[] = []
  const html = renderBlock(def.name, def.example, {
    id: `preview-${def.name}`,
    link: () => null,
    markdown: () => '',
    headings: [],
    asset: (src) => {
      const path = vault.resolveLink(src)
      if (!path) return null
      const now = assetUrlNow(vault, path)
      if (!now) missing.push(path)
      return now
    },
  })
  const wanted = missing.join('\n')
  useEffect(() => {
    if (!wanted) return undefined
    let live = true
    void Promise.all(wanted.split('\n').map((p) => assetUrl(vault, p))).then(() => live && setLoaded((n) => n + 1))
    return () => {
      live = false
    }
  }, [wanted, vault])
  useEffect(() => {
    const el = box.current
    if (!el) return undefined
    // Every value in it is escaped by the component's drawing, the same HTML a note shows
    el.innerHTML = html
    const off = wireScrollers(el)
    const offMore = wireMore(el)
    const frame = requestAnimationFrame(() => syncScrollers(el))
    return () => {
      cancelAnimationFrame(frame)
      off()
      offMore()
    }
  }, [html])
  return <div ref={box} className="h-component-preview" role="group" aria-label={`${def.title}, drawn with its example`} />
}
