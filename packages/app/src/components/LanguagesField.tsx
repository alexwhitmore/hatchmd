import { languageName, siteLanguages, translationOf, WORD_LANGUAGES, type SiteConfig } from '@hatch/publish'
import { useId } from 'react'
import { useDraft } from '../hooks.ts'

/** The language codes typed in the field, in order, as site.json keeps them */
const parse = (raw: string) => raw.split(/[\s,]+/).filter(Boolean)

/**
 * Publish settings: the languages the site is written in, default first. Under the field, each language with how many
 * pages are translated into it, so a missing translation is easy to spot (i18n.ts)
 */
export function LanguagesField({ config, notes, update }: { config: SiteConfig; notes: string[]; update: (patch: Partial<SiteConfig>) => void }) {
  const id = useId()
  const saved = (config.languages ?? []).join(', ')
  const [raw, setRaw] = useDraft(saved)
  const commit = () => {
    const codes = parse(raw)
    update({ languages: codes.length ? codes : undefined })
  }
  const codes = siteLanguages({ languages: parse(raw) })
  const folders = config.folders ?? []
  const counts = new Map<string, number>()
  for (const n of notes) {
    const t = codes.length ? translationOf(n, codes, folders) : null
    if (t) counts.set(t.code, (counts.get(t.code) ?? 0) + 1)
  }
  const one = parse(raw)[0]?.toLowerCase()
  return (
    <div className="h-field">
      <label htmlFor={id}>Languages</label>
      <input
        id={id}
        className="h-input"
        value={raw}
        placeholder="en, ja"
        spellCheck={false}
        autoCapitalize="off"
        aria-describedby={`${id}-help`}
        onChange={(e) => setRaw(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <p id={`${id}-help`} className="h-help">
        {codes.length
          ? codes.map((c, i) => `${languageName(c)}${i ? `: ${counts.get(c) ?? 0} translated` : ' (default)'}`).join(' · ')
          : one && one !== 'en'
            ? `The whole site in ${languageName(one)}.`
            : 'Language codes, default first. A translation is a note named like Guide.ja.md beside the original.'}
        {codes.some((c, i) => i && !WORD_LANGUAGES.includes(c.split('-')[0]!) && c.split('-')[0] !== 'en')
          ? ' Words like Search stay in English for languages Hatch doesn’t know; set them in site.json words.'
          : ''}
      </p>
    </div>
  )
}
