import type { SiteConfig } from '@hatch/publish'
import { useId } from 'react'
import { Button, IconButton, SwitchRow } from './ui.tsx'
import { Select } from './Select.tsx'

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i
const HEX = /^#[0-9a-f]{6}$/i

type Link = NonNullable<SiteConfig['links']>[number]

/** Docs site settings: tabs, logo, icon, stylesheet, accent color, header and footer links */
export function DocsSettings({ config, files, update }: { config: SiteConfig; files: string[]; update: (patch: Partial<SiteConfig>) => void }) {
  const ids = { logo: useId(), dark: useId(), accent: useId(), links: useId(), icon: useId(), css: useId(), foot: useId(), edit: useId(), spec: useId() }
  const pictures = files.filter((f) => IMAGE.test(f) && !f.startsWith('.'))
  const links = config.links ?? []
  const styles = files.filter((f) => /\.css$/i.test(f) && !f.startsWith('.'))
  const footer = config.footer ?? {}
  const footLinks = footer.links ?? []
  const setFooter = (patch: Partial<NonNullable<SiteConfig['footer']>>) => update({ footer: { ...footer, ...patch } })
  const setFootLink = (i: number, patch: Partial<Link>) => setFooter({ links: footLinks.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const setLink = (i: number, patch: Partial<Link>) => update({ links: links.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const accent = config.accent ?? ''
  // One API reference here: more than one is set in site.json, and shown as is
  const refs = Array.isArray(config.openapi) ? config.openapi : config.openapi ? [config.openapi] : []
  const ref = refs.length === 1 ? refs[0]! : undefined
  const specs = files.filter((f) => /\.(json|ya?ml)$/i.test(f) && !f.startsWith('.') && !f.split('/').some((s) => s.startsWith('.')))
  const pictureSelect = (id: string, value: string | undefined, onChange: (v: string | undefined) => void, none: string) => (
    <Select id={id} value={value ?? ''} options={[{ value: '', label: none }, ...pictures.map((p) => ({ value: p, label: p }))]} onChange={(v) => onChange(v || undefined)} />
  )
  return (
    <section className="h-publish-section" aria-label="Docs">
      <h3>Docs</h3>
      <SwitchRow
        checked={!!config.tabs}
        onChange={(tabs) => update({ tabs })}
        label="Show top-level folders as tabs"
        description="Each folder in what you publish becomes a tab in the header, with its own sidebar. Pages outside them go under Overview."
      />
      <SwitchRow
        checked={!!config.transitions}
        onChange={(on) => update({ transitions: on || undefined })}
        label="Fade between pages"
        description="Pages cross-fade as readers move between them. Off, each page shows at once. Readers who ask their device for less motion never see the fade."
      />
      <div className="h-publish-two">
        <div className="h-field">
          <label htmlFor={ids.logo}>Logo</label>
          {pictureSelect(ids.logo, config.logo, (logo) => update({ logo }), 'The site title')}
        </div>
        <div className="h-field">
          <label htmlFor={ids.dark}>Logo in dark mode</label>
          {pictureSelect(ids.dark, config.logoDark, (logoDark) => update({ logoDark }), 'The same logo')}
        </div>
      </div>
      <div className="h-publish-two">
        <div className="h-field">
          <label htmlFor={ids.icon}>Tab icon</label>
          {pictureSelect(ids.icon, config.favicon || undefined, (favicon) => update({ favicon }), 'The logo')}
        </div>
        <div className="h-field">
          <label htmlFor={ids.css}>Stylesheet</label>
          <Select id={ids.css} value={config.css ?? ''} options={[{ value: '', label: 'None' }, ...styles.map((f) => ({ value: f, label: f }))]} onChange={(v) => update({ css: v || undefined })} />
        </div>
      </div>
      <div className="h-field">
        <label htmlFor={ids.accent}>Accent color</label>
        <input
          id={ids.accent}
          className="h-input"
          value={accent}
          placeholder="From the theme, or a color like #16a34a"
          spellCheck={false}
          aria-describedby={`${ids.accent}-help`}
          aria-invalid={accent !== '' && !HEX.test(accent)}
          onChange={(e) => update({ accent: e.target.value.trim() || undefined })}
        />
        <p id={`${ids.accent}-help`} className="h-help">
          {accent && !HEX.test(accent) ? 'Write it as # and six digits or letters, like #16a34a.' : 'Links, the page you’re on and the current section use it.'}
        </p>
      </div>
      <fieldset className="h-publish-links" aria-describedby={`${ids.links}-help`}>
        <legend>Header links</legend>
        {links.map((l, i) => (
          <div key={i} className="h-publish-link">
            <input className="h-input" aria-label={`Link ${i + 1} text`} placeholder="GitHub" value={l.label} onChange={(e) => setLink(i, { label: e.target.value })} />
            <input
              className="h-input"
              aria-label={`Link ${i + 1} address`}
              placeholder="https://github.com/you"
              value={l.url}
              spellCheck={false}
              onChange={(e) => setLink(i, { url: e.target.value.trim() })}
            />
            <label className="h-checkrow">
              <input type="checkbox" className="h-checkbox" checked={!!l.primary} onChange={(e) => setLink(i, { primary: e.target.checked || undefined })} /> Button
            </label>
            <IconButton icon="x" size="sm" label={`Remove ${l.label || `link ${i + 1}`}`} onClick={() => update({ links: links.filter((_, j) => j !== i) })} />
          </div>
        ))}
        <p id={`${ids.links}-help`} className="h-help">
          Shown on the right of the header. Tick Button for the one you want people to press, like Sign up.
        </p>
        {links.length < 6 && (
          <Button size="sm" onClick={() => update({ links: [...links, { label: '', url: '' }] })}>
            Add link
          </Button>
        )}
      </fieldset>
      <div className="h-field">
        <label htmlFor={ids.edit}>Edit link</label>
        <input
          id={ids.edit}
          className="h-input"
          value={config.editUrl ?? ''}
          placeholder="https://github.com/you/docs/edit/main/{path}"
          spellCheck={false}
          aria-describedby={`${ids.edit}-help`}
          onChange={(e) => update({ editUrl: e.target.value.trim() || undefined })}
        />
        <p id={`${ids.edit}-help`} className="h-help">
          Adds Edit this page under each page. {'{path}'} becomes the note’s path in this vault.
        </p>
      </div>
      {refs.length > 1 ? (
        <p className="h-help">{refs.length} API references are set in .hatch/site.json.</p>
      ) : (
        <div className="h-field">
          <label htmlFor={ids.spec}>API reference</label>
          <Select
            id={ids.spec}
            value={ref?.spec ?? ''}
            options={[{ value: '', label: 'None' }, ...specs.map((f) => ({ value: f, label: f }))]}
            onChange={(v) => update({ openapi: v ? { ...ref, spec: v } : undefined })}
          />
          <p className="h-help">An OpenAPI spec in this vault. Each publish makes a page for every endpoint from it, with code samples and example answers.</p>
        </div>
      )}
      {ref && (
        <SwitchRow
          checked={ref.tryIt !== false}
          onChange={(on) => update({ openapi: { ...ref, tryIt: on ? undefined : false } })}
          label="Try it on endpoint pages"
          description="Readers call the API from their browser with their own key, which is never saved."
        />
      )}
      {ref && ref.tryIt !== false && (
        <SwitchRow
          checked={!!ref.tryAnyServer}
          onChange={(on) => update({ openapi: { ...ref, tryAnyServer: on || undefined } })}
          label="Readers use their own server"
          description="Try it sends to the Base URL a reader types, for an API people host themselves."
        />
      )}
      <SwitchRow
        checked={!!config.lastUpdated}
        onChange={(on) => update({ lastUpdated: on || undefined })}
        label="Show when pages last changed"
        description="Under each page, from its updated property, or else when its file last changed."
      />
      <fieldset className="h-publish-links" aria-describedby={`${ids.foot}-help`}>
        <legend>Footer links</legend>
        {footLinks.map((l, i) => (
          <div key={i} className="h-publish-link">
            <input className="h-input" aria-label={`Footer link ${i + 1} text`} placeholder="Privacy" value={l.label} onChange={(e) => setFootLink(i, { label: e.target.value })} />
            <input
              className="h-input"
              aria-label={`Footer link ${i + 1} address`}
              placeholder="https://you.com/privacy"
              value={l.url}
              spellCheck={false}
              onChange={(e) => setFootLink(i, { url: e.target.value.trim() })}
            />
            <IconButton icon="x" size="sm" label={`Remove ${l.label || `footer link ${i + 1}`}`} onClick={() => setFooter({ links: footLinks.filter((_, j) => j !== i) })} />
          </div>
        ))}
        <p id={`${ids.foot}-help`} className="h-help">
          Shown along the bottom of every page, like your blog, terms and social profiles.
        </p>
        {footLinks.length < 24 && (
          <Button size="sm" onClick={() => setFooter({ links: [...footLinks, { label: '', url: '' }] })}>
            Add footer link
          </Button>
        )}
      </fieldset>
      <LandingSettings config={config} files={files} update={update} />
      <SwitchRow
        checked={footer.credit !== false}
        onChange={(on) => setFooter({ credit: on ? undefined : false })}
        label="Show Made with Hatch"
        description="A small credit in the footer. Turn it off and the footer holds only your own links."
      />
    </section>
  )
}

const PARTS = [
  { id: 'hero', label: 'Title and buttons', description: 'The site’s name, what it is, the buttons from the home note and a search field.' },
  { id: 'text', label: 'The home note’s text', description: 'Whatever the home note says, with its blocks.' },
  { id: 'sections', label: 'Sections', description: 'Every top-level folder, with its first pages or as a card.' },
  { id: 'ai', label: 'Where AI tools read the site', description: 'A line pointing to llms.txt and the Markdown copy of each page.' },
] as const

/** The home page: which parts show, how the sections look, and the header, footer and HTML file */
function LandingSettings({ config, files, update }: { config: SiteConfig; files: string[]; update: (patch: Partial<SiteConfig>) => void }) {
  const ids = { sections: useId(), html: useId(), at: useId() }
  const landing = config.landing ?? {}
  const set = (patch: Partial<NonNullable<SiteConfig['landing']>>) => {
    const next = Object.fromEntries(Object.entries({ ...landing, ...patch }).filter(([, v]) => v !== undefined))
    update({ landing: Object.keys(next).length ? next : undefined })
  }
  const parts = landing.parts ?? PARTS.map((p) => p.id)
  const toggle = (id: string, on: boolean) => {
    // Keeps the order and any components already listed. A part turned back on goes before the next built-in one after it
    const later = PARTS.slice(PARTS.findIndex((p) => p.id === id) + 1).map((p) => p.id as string)
    const at = parts.findIndex((p) => later.includes(p))
    const next = !on ? parts.filter((p) => p !== id) : at < 0 ? [...parts, id] : [...parts.slice(0, at), id, ...parts.slice(at)]
    set({ parts: next.join() === PARTS.map((p) => p.id).join() ? undefined : next })
  }
  const pages = files.filter((f) => /\.html?$/i.test(f) && !f.startsWith('.'))
  return (
    <fieldset className="h-publish-links">
      <legend>Home page</legend>
      {landing.html ? (
        <p className="h-help">The home page is the HTML file. Write {'<!-- hatch:sections -->'} in it (or hero, text, ai, search) to put that part there.</p>
      ) : (
        PARTS.map((p) => <SwitchRow key={p.id} checked={parts.includes(p.id)} onChange={(on) => toggle(p.id, on)} label={p.label} description={p.description} />)
      )}
      <div className="h-publish-two">
        <div className="h-field">
          <label htmlFor={ids.sections}>Sections look</label>
          <Select
            id={ids.sections}
            value={landing.sections ?? 'index'}
            options={[
              { value: 'index', label: 'With their first pages' },
              { value: 'cards', label: 'A card each' },
            ]}
            onChange={(v) => set({ sections: v === 'cards' ? 'cards' : undefined })}
          />
        </div>
        <div className="h-field">
          <label htmlFor={ids.html}>Draw from an HTML file</label>
          <Select
            id={ids.html}
            value={landing.html ?? ''}
            options={[{ value: '', label: 'None, use the home note' }, ...pages.map((f) => ({ value: f, label: f }))]}
            onChange={(v) => set({ html: v || undefined })}
          />
        </div>
      </div>
      <SwitchRow
        checked={landing.search !== false}
        onChange={(on) => set({ search: on ? undefined : false })}
        label="Search field under the title"
        description="Search stays in the header and opens with ⌘K (Ctrl K off a Mac) either way."
      />
      <SwitchRow
        checked={landing.header !== false}
        onChange={(on) => set({ header: on ? undefined : false })}
        label="Header on the home page"
        description="Turn it off for a home page that brings its own. Every other page keeps it."
      />
      <SwitchRow checked={landing.footer !== false} onChange={(on) => set({ footer: on ? undefined : false })} label="Footer on the home page" description="Every other page keeps it." />
      <p className="h-help">
        For full control, give the home note layout: blank and lay it out with columns, cards and your own components, or pick an HTML file. Both keep the site’s theme and search.
      </p>
    </fieldset>
  )
}
