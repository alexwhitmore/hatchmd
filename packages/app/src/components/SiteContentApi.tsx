import { useId, useState } from 'react'
import { Icon } from './Icon.tsx'
import { Button, SwitchRow } from './ui.tsx'

/**
 * The site's content API: every published page as JSON, for building another
 * site or app on these notes. Off unless the owner turns it on, since it
 * includes each page's properties, not only what the page shows. Careers
 * sites don't offer it: their job notes hold hiring details.
 */
export function SiteContentApi({ enabled, onChange, url }: { enabled: boolean; onChange(on: boolean): void; url: string | null }) {
  const [note, setNote] = useState('')
  const id = useId()
  const address = url ? new URL('api/pages.json', url).href : null
  return (
    <section className="h-publish-section" aria-labelledby={id}>
      <h3 id={id}>Content API</h3>
      <SwitchRow
        checked={enabled}
        onChange={onChange}
        label="Publish pages as JSON"
        description="Each page’s title, date, tags, properties, Markdown and HTML, for building your own site or app on your notes. Properties are included even when the page doesn’t show them."
      />
      {enabled && (
        <div className="h-publish-embed">
          {address && (
            <div className="h-publish-url">
              <Icon name="link" size={14} />
              <span className="h-publish-domain-name">{address}</span>
            </div>
          )}
          <p className="h-help">
            {address
              ? 'The list of pages, from your next publish on. Each page in it links to its own file with the full text. Any site can read them.'
              : 'After you publish, the list of pages is at api/pages.json on your site. Each page in it links to its own file with the full text.'}
          </p>
          {address && (
            <Button
              icon="link"
              onClick={() =>
                void navigator.clipboard.writeText(address).then(
                  () => setNote('Address copied.'),
                  () => setNote('Couldn’t copy. Select the address above instead.'),
                )
              }
            >
              Copy API address
            </Button>
          )}
          <p className="h-help" role="status">
            {note}
          </p>
        </div>
      )}
    </section>
  )
}
