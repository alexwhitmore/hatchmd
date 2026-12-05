import type { SiteConfig } from '@hatch/publish'
import type { Vault } from '@hatch/vault'
import { useId } from 'react'
import { Select } from './Select.tsx'

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif)$/i

/** The logo or photo beside the site name, and one for dark mode, picked from the vault's pictures */
export function SiteLogo({ config, vault, update }: { config: SiteConfig; vault: Vault; update(patch: Partial<SiteConfig>): void }) {
  const ids = { logo: useId(), dark: useId() }
  const pictures = vault.entries().flatMap((e) => (e.kind === 'file' && IMAGE.test(e.path) && !e.path.startsWith('.') ? [e.path] : []))
  const options = (none: string) => [{ value: '', label: none }, ...pictures.map((p) => ({ value: p, label: p }))]
  return (
    <div className="h-publish-two">
      <div className="h-field">
        <label htmlFor={ids.logo}>Logo or photo</label>
        <Select id={ids.logo} value={config.logo ?? ''} options={options('None')} onChange={(v) => update({ logo: v || undefined, ...(v ? {} : { logoDark: undefined }) })} />
      </div>
      {config.logo && (
        <div className="h-field">
          <label htmlFor={ids.dark}>In dark mode</label>
          <Select id={ids.dark} value={config.logoDark ?? ''} options={options('The same picture')} onChange={(v) => update({ logoDark: v || undefined })} />
        </div>
      )}
    </div>
  )
}

/** A note whose words go in the header beside the name, or above the footer, on every page */
const SLOT_TEXT = {
  header: ['Words in the header', 'A note shown beside the site name on every page, like links to your profiles.'],
  footer: ['Words above the footer', 'A note shown at the bottom of every page, above the footer line.'],
  post: ['Under each post', 'A note shown under every post, like an author card or a newsletter box. Your own components work here.'],
} as const

export function SiteSlot({ where, config, vault, update }: { where: 'header' | 'footer' | 'post'; config: SiteConfig; vault: Vault; update(patch: Partial<SiteConfig>): void }) {
  const id = useId()
  const notes = vault.allNotes().flatMap((n) => (n.path.startsWith('.') ? [] : [n.path]))
  const value = config.slots?.[where] ?? ''
  const set = (v: string) => {
    const slots = { ...config.slots, [where]: v || undefined }
    if (!v) delete slots[where]
    update({ slots: Object.keys(slots).length ? slots : undefined })
  }
  return (
    <div className="h-field">
      <label htmlFor={id}>{SLOT_TEXT[where][0]}</label>
      <Select id={id} value={value} options={[{ value: '', label: 'None' }, ...notes.map((p) => ({ value: p, label: p }))]} onChange={set} />
      <p className="h-help">{SLOT_TEXT[where][1]}</p>
    </div>
  )
}
