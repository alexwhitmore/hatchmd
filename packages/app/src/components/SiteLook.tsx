import {
  checkStyle,
  fieldRule,
  fieldValue,
  type OwnTemplate,
  type PreviewPart,
  readSiteTemplates,
  resolveStyle,
  saveSiteTemplate,
  type SiteConfig,
  type SiteStyle,
  STYLE_FIELDS,
  STYLE_GROUPS,
  type StyleField,
  type StyleGroup,
  type StyleKey,
  TEMPLATES,
  TEMPLATE_IDS,
  type TemplateId,
} from '@hatch/publish'
import type { Theme } from '@hatch/theme'
import type { Vault } from '@hatch/vault'
import { Fragment, useId, useState } from 'react'
import { Button, Range, Segmented, SwitchRow } from './ui.tsx'
import { Select } from './Select.tsx'
import { SiteFooter } from './SiteFooter.tsx'
import { SiteLogo, SiteSlot } from './SiteLogo.tsx'
import { SiteLookPreview } from './SiteLookPreview.tsx'
import { SiteBlocks } from './SiteBlocks.tsx'

type Update = (patch: Partial<SiteConfig>) => void
type Own = Partial<SiteStyle>
type Tab = StyleGroup | 'Colors' | 'JSON'
const TABS: Tab[] = [...STYLE_GROUPS, 'Colors', 'JSON']
/** Where a click on the preview leads: the tab with that part's settings */
const PART_TAB: Record<PreviewPart, Tab> = { header: 'Header', posts: 'Posts', footer: 'Details', text: 'Text' }

/** Short choices fit a switch of buttons; longer ones get a Select */
const segmentFits = (choices: Record<string, string>) => Object.keys(choices).length <= 3 && Object.values(choices).join('').length <= 28

/**
 * A blog or portfolio's look beyond the theme: the template, then every setting
 * by group, drawn from STYLE_FIELDS (the same list agents read, in
 * @hatch/publish styleFields.ts). Each change saves to site.json at once, and
 * the preview above the settings redraws.
 */
export function SiteLook({
  config,
  update,
  vault,
  themes,
  saved,
  onSaved,
}: {
  config: SiteConfig
  update: Update
  vault: Vault
  themes: Theme[]
  saved: OwnTemplate[]
  /** The vault's templates after a save, as readSiteTemplates reads them */
  onSaved(read: { templates: OwnTemplate[]; ids: string[] }): void
}) {
  const label = useId()
  const s = resolveStyle(config.template, config.style, saved) ?? resolveStyle(undefined, {})!
  const own: Own = config.style ?? {}
  const save = (next: Own) => update({ style: Object.keys(next).length ? next : undefined })
  const changed = Object.keys(own).filter((k) => k !== 'tagline').length
  const [tab, setTab] = useState<Tab>('Text')
  return (
    <section className="h-publish-section" aria-labelledby={label}>
      <h3 id={label}>Look</h3>
      <p className="h-help">A template sets fonts, sizes, spacing, the header and how posts are listed. Some bring colors too, until you pick a theme. Change any part of it below.</p>
      <ul className="h-publish-templates" aria-label="Template">
        {[...TEMPLATES, ...saved].map((t) => (
          <li key={t.id}>
            <button type="button" className="h-gallery-card" aria-pressed={(config.template ?? 'hatch') === t.id} onClick={() => update({ template: t.id === 'hatch' ? undefined : t.id })}>
              <span className="h-gallery-title">{t.name}</span>
              <span className="h-gallery-desc">{t.help || (isBuiltIn(t.id) ? '' : 'Saved in this vault.')}</span>
            </button>
          </li>
        ))}
      </ul>
      <SaveTemplate
        config={config}
        own={own}
        saved={saved}
        vault={vault}
        onSaved={(id, list) => {
          onSaved(list)
          update({ template: id, style: own.tagline ? { tagline: own.tagline } : undefined })
        }}
      />
      {changed > 0 && (
        <p className="h-help h-publish-look-changed">
          {changed === 1 ? '1 setting changed' : `${changed} settings changed`} from the template.{' '}
          <Button size="sm" variant="ghost" onClick={() => save(own.tagline ? { tagline: own.tagline } : {})}>
            Use the template’s
          </Button>
        </p>
      )}
      <SiteLookPreview vault={vault} config={config} themes={themes} onPick={(part) => setTab(PART_TAB[part])} />
      <p className="h-help">Click a part of the page to see its settings. Links open that page here.</p>
      <div className="h-publish-look-tabs">
        <Segmented<Tab> label="Settings" value={tab} options={TABS.map((t) => ({ value: t, label: t }))} onChange={setTab} />
      </div>
      {tab === 'Colors' ? (
        <StyleColors own={own} s={s} save={save} />
      ) : tab === 'Blocks' ? (
        <SiteBlocks config={config} s={s} own={own} save={save} update={update} vault={vault} />
      ) : tab === 'JSON' ? (
        <StyleJson style={own} template={config.template} saved={saved} onChange={(style) => update({ style })} />
      ) : (
        <div className="h-publish-look-fields" role="group" aria-label={tab}>
          {tab === 'Header' && <SiteLogo config={config} vault={vault} update={update} />}
          {tab === 'Header' && <SiteSlot where="header" config={config} vault={vault} update={update} />}
          {STYLE_FIELDS.filter((f) => f.group === tab && (config.logo || !f.key.startsWith('logo'))).map((f) => (
            <Fragment key={f.key}>
              {f.part && <h4 className="h-publish-look-part">{f.part}</h4>}
              <Field f={f} s={s} own={own} save={save} />
            </Fragment>
          ))}
          {tab === 'Posts' && <SiteSlot where="post" config={config} vault={vault} update={update} />}
          {tab === 'Details' && <SiteSlot where="footer" config={config} vault={vault} update={update} />}
          {tab === 'Details' && <SiteFooter config={config} update={update} />}
          {tab === 'Details' && (
            <SwitchRow
              checked={!!config.transitions}
              onChange={(on) => update({ transitions: on || undefined })}
              label="Fade between pages"
              description="Pages cross-fade as readers move between them. Readers who ask their device for less motion never see it."
            />
          )}
        </div>
      )}
    </section>
  )
}

const isBuiltIn = (id: string): id is TemplateId => (TEMPLATE_IDS as readonly string[]).includes(id)

/** A saved template's settings with the site's changes on top, one text role or color mode at a time */
function merge(base: Own, top: Own): Own {
  const out: Own = { ...base, ...top }
  if (base.colors || top.colors) out.colors = { ...base.colors, ...top.colors } as SiteStyle['colors']
  if (base.font || top.font) out.font = { ...base.font, ...top.font } as SiteStyle['font']
  if (base.type || top.type) {
    const type: NonNullable<Own['type']> = { ...base.type }
    for (const [role, t] of Object.entries(top.type ?? {})) type[role as keyof typeof type] = { ...type[role as keyof typeof type], ...t }
    out.type = type
  }
  return out
}

/**
 * Saves the current look as a template in the vault (.hatch/site-templates), then
 * picks it, so it can be used again here or copied to another vault as one file
 */
function SaveTemplate({
  config,
  own,
  saved,
  vault,
  onSaved,
}: {
  config: SiteConfig
  own: Own
  saved: OwnTemplate[]
  vault: Vault
  onSaved(id: string, read: { templates: OwnTemplate[]; ids: string[] }): void
}) {
  const id = useId()
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mine = saved.find((t) => t.id === config.template)
  const save = async () => {
    if (!name?.trim() || busy) return
    const { tagline: _, ...rest } = own
    setBusy(true)
    setError('')
    try {
      const tid = await saveSiteTemplate(
        vault,
        { name, base: mine ? mine.base : isBuiltIn(config.template ?? 'hatch') ? (config.template as TemplateId | undefined) : undefined, style: mine ? merge(mine.style, rest) : rest },
        saved.map((t) => t.id),
      )
      const read = await readSiteTemplates(vault)
      setName(null)
      onSaved(tid, read)
    } catch (e) {
      setError(`The template wasn't saved: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }
  if (name === null)
    return (
      <p className="h-help">
        <Button size="sm" variant="ghost" onClick={() => setName(mine ? `${mine.name} 2` : 'My look')}>
          Save this look as a template
        </Button>
      </p>
    )
  return (
    <form
      className="h-publish-save-template"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <label htmlFor={id}>Template name</label>
      <input id={id} className="h-input" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setName(null)} />
      <Button size="sm" type="submit" disabled={!name.trim() || busy}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setName(null)}>
        Cancel
      </Button>
      {error ? (
        <p className="h-form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  )
}

const isFont = (f: StyleField): f is StyleField & { key: 'font.body' | 'font.headings' } => f.key === 'font.body' || f.key === 'font.headings'

/** Sets one field in the site's own style, or takes it out (back to the template's) */
function setField(own: Own, f: StyleField, v: string | number | undefined): Own {
  if (isFont(f)) {
    const font: Record<string, string> = { ...own.font }
    const which = f.key === 'font.body' ? 'body' : 'headings'
    if (v === undefined) delete font[which]
    else font[which] = String(v)
    const { font: _, ...rest } = own
    return Object.keys(font).length ? { ...rest, font: font as SiteStyle['font'] } : rest
  }
  const next: Own = { ...own, [f.key]: v }
  if (v === undefined) delete next[f.key as keyof Own]
  return next
}

const isOwn = (own: Own, f: StyleField) => (isFont(f) ? own.font?.[f.key === 'font.body' ? 'body' : 'headings'] !== undefined : own[f.key as StyleKey] !== undefined)

/** One setting: a slider, switch, choice or text box, with a way back to the template's value once changed */
function Field({ f, s, own, save }: { f: StyleField; s: SiteStyle; own: Own; save(next: Own): void }) {
  const id = useId()
  const rule = fieldRule(f)
  const value = fieldValue(s, f)
  const set = (v: string | number | undefined) => save(setField(own, f, v))
  const reset = isOwn(own, f) && f.key !== 'tagline' && (
    <Button size="sm" variant="ghost" className="h-publish-reset" onClick={() => set(undefined)}>
      Template’s
    </Button>
  )
  if (f.choices && Object.keys(f.choices).join() === 'show,hide')
    return (
      <div className="h-publish-field-row">
        <SwitchRow checked={value === 'show'} onChange={(on) => set(on ? 'show' : 'hide')} label={f.label} />
        {reset}
      </div>
    )
  if (rule.kind === 'number')
    return (
      <div className="h-publish-field-row">
        <div className="h-publish-field-head">
          <label htmlFor={id}>
            {f.label}{' '}
            <span className="h-publish-value">
              {value}
              {f.unit}
            </span>
          </label>
          {reset}
        </div>
        <Range id={id} min={rule.min} max={rule.max} step={f.step} value={Number(value)} onChange={(v) => set(Math.round(v * 100) / 100)} />
      </div>
    )
  if (f.choices) {
    const choices = isFont(f) ? { ...f.choices, ...Object.fromEntries((s.fonts ?? []).map((x) => [x.name, x.name])) } : f.choices
    const options = Object.entries(choices).map(([v, l]) => ({ value: v, label: l }))
    const fits = segmentFits(choices)
    return (
      <div className={fits ? 'h-publish-field-row' : 'h-field'}>
        <div className="h-publish-field-head">
          {fits ? <span className="h-studio-label">{f.label}</span> : <label htmlFor={id}>{f.label}</label>}
          {reset}
        </div>
        {fits ? <Segmented label={f.label} value={String(value)} options={options} onChange={set} /> : <Select id={id} value={String(value)} options={options} onChange={set} />}
      </div>
    )
  }
  return (
    <div className="h-field">
      <label htmlFor={id}>{f.label}</label>
      <input
        id={id}
        className="h-input"
        value={String(value)}
        maxLength={rule.kind === 'text' ? rule.max : undefined}
        placeholder={f.key === 'tagline' ? 'A line under the site name, like Design Engineer' : 'Writing'}
        // An empty heading is a choice (no heading); an empty tagline is no tagline
        onChange={(e) => set(e.target.value || (f.key === 'postsLabel' ? '' : undefined))}
      />
    </div>
  )
}

type Mode = 'light' | 'dark'
type Palette = { bg: string; text: string; accent: string }
const START: Record<Mode, Palette> = { light: { bg: '#ffffff', text: '#1a1a1a', accent: '#2f6fdb' }, dark: { bg: '#141414', text: '#ededed', accent: '#7aa2f7' } }
const HEX6 = /^#[0-9a-f]{6}$/i
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const NAMES: Record<keyof Palette, string> = { bg: 'Background', text: 'Text', accent: 'Accent' }

/** Three colors per mode. Set here, they win over themes; Hatch works out the rest and keeps text readable */
function StyleColors({ own, s, save }: { own: Own; s: SiteStyle; save(next: Own): void }) {
  const ids = useId()
  const [draft, setDraft] = useState<Partial<Record<string, string>>>({})
  const current = (mode: Mode): Palette => own.colors?.[mode] ?? s.colors?.[mode] ?? START[mode]
  // While typing, only a full #rrggbb saves, so #1a1 isn't kept on the way to #1a1a1a; leaving the box also takes #rgb
  const set = (mode: Mode, k: keyof Palette, v: string, done = false) => {
    setDraft((d) => ({ ...d, [`${mode}.${k}`]: v }))
    if (!(done ? HEX : HEX6).test(v)) return
    save({ ...own, colors: { light: current('light'), dark: current('dark'), [mode]: { ...current(mode), [k]: v } } })
  }
  const useTheme = () => {
    setDraft({})
    const { colors: _, ...rest } = own
    save(rest)
  }
  return (
    <div className="h-publish-look-fields">
      <p className="h-help">{own.colors ? 'These colors take the place of the site’s themes.' : 'Change any color to use your own instead of the theme.'}</p>
      {(['light', 'dark'] as const).map((mode) => (
        <fieldset key={mode} className="h-publish-colors">
          <legend>{mode === 'light' ? 'Light' : 'Dark'}</legend>
          {(['bg', 'text', 'accent'] as const).map((k) => {
            const v = draft[`${mode}.${k}`] ?? current(mode)[k]
            const id = `${ids}-${mode}-${k}`
            return (
              <div key={k} className="h-studio-color">
                <label htmlFor={id}>{NAMES[k]}</label>
                <span className="h-studio-pick">
                  <input
                    type="color"
                    className="h-input"
                    aria-label={`${mode === 'light' ? 'Light' : 'Dark'} ${NAMES[k].toLowerCase()} picker`}
                    value={HEX6.test(v) ? v : '#000000'}
                    onChange={(e) => set(mode, k, e.target.value)}
                  />
                  <input
                    id={id}
                    className="h-input"
                    value={v}
                    spellCheck={false}
                    aria-invalid={!HEX.test(v)}
                    onChange={(e) => set(mode, k, e.target.value.trim())}
                    onBlur={(e) => set(mode, k, e.target.value.trim(), true)}
                  />
                </span>
              </div>
            )
          })}
        </fieldset>
      ))}
      {own.colors && (
        <Button size="sm" variant="ghost" onClick={useTheme}>
          Use the theme’s colors
        </Button>
      )}
    </div>
  )
}

/**
 * The site's own style as JSON. Saved when it's valid JSON; problems the checker
 * finds are listed under it, and the site leaves those values out until fixed
 */
function StyleJson({ style, template, saved, onChange }: { style: Own; template: SiteConfig['template']; saved: OwnTemplate[]; onChange(style: Own | undefined): void }) {
  const id = useId()
  const shown = JSON.stringify(style, null, 2)
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? shown
  let parsed: unknown = undefined
  let bad = false
  try {
    parsed = JSON.parse(text)
  } catch {
    bad = true
  }
  const problems = bad ? ['This isn’t valid JSON yet.'] : checkStyle(template, parsed, saved)
  return (
    <div className="h-field">
      <label htmlFor={id}>style in .hatch/site.json</label>
      <textarea
        id={id}
        className="h-input h-publish-json"
        spellCheck={false}
        rows={Math.min(18, Math.max(6, text.split('\n').length + 1))}
        value={text}
        aria-describedby={`${id}-help`}
        aria-invalid={problems.length > 0}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (bad || draft === null) return
          const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Own) : {}
          onChange(Object.keys(obj).length ? obj : undefined)
          setDraft(null)
        }}
      />
      <div id={`${id}-help`} className="h-help">
        {problems.length ? (
          <ul className="h-publish-problems">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : (
          'Changes on top of the template, saved when you leave the box. Every setting, its range and what it means is in site.schema.json next to site.json, so coding agents can edit it too.'
        )}
      </div>
    </div>
  )
}
