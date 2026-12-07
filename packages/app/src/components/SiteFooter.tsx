import type { SiteConfig } from '@hatch/publish'
import { useId } from 'react'
import { Button, IconButton, SwitchRow } from './ui.tsx'

type Link = { label: string; url: string }

/**
 * The footer's links (label and address, in order), the "© author" line and the "Made with Hatch" line.
 * Saved to site.json's footer as they change; a link shows once it has both parts
 */
export function SiteFooter({ config, update }: { config: SiteConfig; update(patch: Partial<SiteConfig>): void }) {
  const ids = useId()
  const links: Link[] = config.footer?.links ?? []
  const credit = config.footer?.credit !== false
  const copyright = config.footer?.copyright !== false
  const save = (next: Link[], c = credit, mine = copyright) => {
    const footer = { ...(next.length ? { links: next } : {}), ...(c ? {} : { credit: false }), ...(mine ? {} : { copyright: false }) }
    update({ footer: Object.keys(footer).length ? footer : undefined })
  }
  const set = (i: number, patch: Partial<Link>) => save(links.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  return (
    <fieldset className="h-publish-footer">
      <legend>Footer links</legend>
      {links.length ? (
        <ul className="h-publish-footer-links">
          {links.map((l, i) => (
            <li key={i}>
              <label className="h-visually-hidden" htmlFor={`${ids}-l${i}`}>
                Link {i + 1} text
              </label>
              <input id={`${ids}-l${i}`} className="h-input" value={l.label} placeholder="GitHub" maxLength={40} onChange={(e) => set(i, { label: e.target.value })} />
              <label className="h-visually-hidden" htmlFor={`${ids}-u${i}`}>
                Link {i + 1} address
              </label>
              <input id={`${ids}-u${i}`} className="h-input" value={l.url} placeholder="https://github.com/you or about/" spellCheck={false} onChange={(e) => set(i, { url: e.target.value.trim() })} />
              <IconButton icon="x" size="sm" label={`Take out link ${i + 1}${l.label ? ` (${l.label})` : ''}`} onClick={() => save(links.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="h-help">Links at the bottom of every page, like your profiles or an About page.</p>
      )}
      <div>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => save([...links, { label: '', url: '' }])}>
          Add a link
        </Button>
      </div>
      {config.author ? <SwitchRow checked={copyright} onChange={(on) => save(links, credit, on)} label={`© ${config.author}`} description="Your name at the bottom of each page." /> : null}
      <SwitchRow checked={credit} onChange={(on) => save(links, on)} label="Made with Hatch" description="A small line at the bottom of each page." />
    </fieldset>
  )
}
