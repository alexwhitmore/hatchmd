import { checkTheme, THEME_SCHEMA_FILE, themeSchema, type Theme, windowBg } from '@hatch/theme'
import { useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import { ThemeStudio } from '../ThemeStudio.tsx'
import { Segmented } from '../ui.tsx'
import { Row } from './Row.tsx'

// -- Appearance --------------------------------------------------------------------------

export function Appearance() {
  const store = useStore()
  const pref = useAppState((s) => s.themePref)
  const contrastPref = useAppState((s) => s.contrastPref)
  const themes = store.allThemes()
  const mode = pref === 'system' ? 'system' : themes.find((t) => t.id === pref)?.appearance === 'dark' ? 'dark' : 'light'
  return (
    <>
      <Row
        label="Mode"
        description="Match your system, or pick one."
        control={
          <Segmented
            label="Mode"
            value={mode}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'System' },
            ]}
            onChange={(v) => store.setTheme(v === 'system' ? 'system' : v === 'dark' ? 'hatch-dark' : 'hatch-light', { animate: true })}
          />
        }
      />
      <Row
        label="Contrast"
        description="Stronger text, icons and lines in any theme."
        control={
          <Segmented
            label="Contrast"
            value={contrastPref}
            options={[
              { value: 'standard', label: 'Standard' },
              { value: 'more', label: 'More' },
              { value: 'system', label: 'System' },
            ]}
            onChange={(v) => store.setContrast(v)}
          />
        }
      />
      <h4 className="h-settings-section">Themes</h4>
      <ThemeGallery themes={themes} />
    </>
  )
}

function ThemeGallery({ themes }: { themes: Theme[] }) {
  const store = useStore()
  const pref = useAppState((s) => s.themePref)
  // Following the system: the card of the theme it shows now is marked too, so one card always says what's in use
  const shown = useAppState((s) => (s.themePref === 'system' ? s.theme.id : null))
  return (
    <div
      className="h-theme-grid"
      role="radiogroup"
      aria-label="Theme"
      tabIndex={-1}
      onKeyDown={(e) => {
        const i = Math.max(
          0,
          themes.findIndex((t) => t.id === pref),
        )
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const next = themes[(i + step + themes.length) % themes.length]!
        store.setTheme(next.id)
        const grid = e.currentTarget
        requestAnimationFrame(() => grid.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
      }}
    >
      {themes.map((t, idx) => {
        const tabbable = pref === t.id || (!themes.some((x) => x.id === pref) && idx === 0)
        const issues = checkTheme(t)
        const k = t.tokens
        return (
          <button
            type="button"
            key={t.id}
            role="radio"
            aria-checked={pref === t.id}
            {...(shown === t.id ? { 'data-current': '', 'aria-description': 'In use now, following your system' } : {})}
            tabIndex={tabbable ? 0 : -1}
            className="h-theme-card"
            onClick={() => store.setTheme(t.id, { animate: true })}
          >
            <span className="h-theme-preview" style={{ background: windowBg(k, t.appearance), borderColor: k.border }} aria-hidden>
              <span className="h-theme-side">
                <i style={{ background: k.textFaint }} />
                <i style={{ background: k.accent }} />
                <i style={{ background: k.textFaint }} />
              </span>
              <span className="h-theme-lines" style={{ background: k.bg, borderColor: k.border }}>
                <i style={{ background: k.text, width: '62%' }} />
                <i style={{ background: k.textMuted, width: '88%' }} />
                <i style={{ background: k.textMuted, width: '74%' }} />
                <i style={{ background: k.link, width: '34%' }} />
              </span>
            </span>
            <span className="h-theme-meta">
              <span className="h-theme-name">{t.name}</span>
              <span className="h-theme-author">{issues.length ? 'Low contrast' : (t.author ?? (t.appearance === 'dark' ? 'Dark' : 'Light'))}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

// -- Community themes ---------------------------------------------------------------------

export function CommunityThemes() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const [, refresh] = useState(0)
  const [studio, setStudio] = useState(false)
  if (studio)
    return (
      <ThemeStudio
        onDone={() => {
          setStudio(false)
          refresh((n) => n + 1)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-make-theme')?.focus())
        }}
      />
    )
  const loaded = store.vaultThemes
  const ok = loaded.flatMap((l) => (l.theme ? [l.theme] : []))
  return (
    <>
      <p className="h-settings-intro">
        Themes are small JSON files in <code>.hatch/themes/</code>. Only <code>bg</code>, <code>text</code> and <code>accent</code> are required. Hatch fills in the rest and fixes any text that would
        be hard to read.
      </p>
      {ok.length > 0 && <ThemeGallery themes={ok} />}
      {loaded
        .filter((l) => l.error)
        .map((l) => (
          <p key={l.file} className="h-plugin-error">
            {l.file}: {l.error}
          </p>
        ))}
      <div className="h-settings-actions">
        <button type="button" className="h-btn primary h-make-theme" onClick={() => setStudio(true)}>
          Make a theme
        </button>
        <button
          type="button"
          className="h-btn"
          onClick={() => {
            if (!vault) return
            store.attempt(async () => {
              await store.loadVaultThemes(vault)
              refresh((n) => n + 1)
            }, 'Themes could not be reloaded.')
          }}
        >
          Reload themes
        </button>
        <button
          type="button"
          className="h-btn"
          onClick={() => {
            if (!vault) return
            store.attempt(async () => {
              // The schema makes editors and agents explain each token and flag a misspelled one
              await vault.fs.writeText(THEME_SCHEMA_FILE, JSON.stringify(themeSchema(), null, 2) + '\n')
              const sample = { $schema: '../theme.schema.json', id: 'my-theme', name: 'My theme', appearance: 'light', tokens: { bg: '#fdfcf8', text: '#1f2328', accent: '#3b6fd8' } }
              await vault.fs.writeText('.hatch/themes/my-theme.json', JSON.stringify(sample, null, 2) + '\n')
              await store.loadVaultThemes(vault)
              refresh((n) => n + 1)
              store.notify('Created .hatch/themes/my-theme.json')
            }, 'The starter theme could not be created.')
          }}
        >
          Create a starter theme
        </button>
      </div>
    </>
  )
}
