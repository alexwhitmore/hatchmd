import { useId, useState } from 'react'
import { SITE_KITS, type SiteKit } from '../siteKits.ts'
import { Button } from './ui.tsx'

/** The first steps of Publish: pick a kit, then pick the site's address. Part of Publish.tsx */

/** First visit: pick what you're making and get a few example notes to start from */
export function StartSite({ busy, onPick }: { busy: boolean; onPick(kit: SiteKit): void }) {
  const id = useId()
  return (
    <section className="h-publish-section" aria-labelledby={id}>
      <h3 id={id}>What are you making?</h3>
      <p className="h-help">Pick one to add a few example notes in a new folder, ready to publish. Your other notes aren’t touched. Or skip this and choose folders below.</p>
      <ul className="h-publish-kits">
        {SITE_KITS.map((k) => (
          <li key={k.id}>
            <button type="button" className="h-gallery-card" aria-disabled={busy} onClick={() => !busy && onPick(k)}>
              <span className="h-gallery-title">{k.title}</span>
              <span className="h-gallery-desc">{k.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function SlugPicker({ initial, id, onPublish, busy, publishing }: { initial: string; id: string; onPublish(slug: string): void; busy: boolean; publishing: boolean }) {
  const [slug, setSlug] = useState(initial)
  const valid = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)
  return (
    <form
      className="h-field"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && !busy) onPublish(slug)
      }}
    >
      <label htmlFor={id}>Address</label>
      <div className="h-publish-slug">
        <span aria-hidden>/s/</span>
        <input id={id} className="h-input" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} aria-invalid={!valid} aria-describedby={`${id}-help`} spellCheck={false} />
        <Button variant="primary" type="submit" aria-disabled={!valid || busy} loading={publishing}>
          Publish
        </Button>
      </div>
      <small id={`${id}-help`} className={`h-help ${valid ? '' : 'invalid'}`}>
        {valid ? 'You can share it right after. It starts out public.' : 'Use 3 to 40 lowercase letters, numbers and dashes.'}
      </small>
    </form>
  )
}

/**
 * Email updates: a subscribe form on the site, and sending a published post
 * to the people who confirmed. Nothing more: no editor, no campaigns.
 */
/** Embed codes for the site's forms, found by building it (only when asked: a build isn't free) */
