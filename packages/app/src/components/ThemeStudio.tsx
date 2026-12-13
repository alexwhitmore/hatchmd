import { tokenize } from '@hatch/highlight'
import { applyTheme, checkTheme, contrast, deriveTheme, isSafeTokenValue, parseColor, SYNTAX_KEYS, type Theme, themeToCss } from '@hatch/theme'
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { withContrast } from '../store/themes.ts'
import { Icon } from './Icon.tsx'
import { Segmented, Switch } from './ui.tsx'

const STARTS = {
  light: { bg: '#fbfaf7', text: '#1f2328', accent: '#2f6fdb' },
  dark: { bg: '#15161a', text: '#e6e6e9', accent: '#7aa2f7' },
}

type SyntaxKey = (typeof SYNTAX_KEYS)[number]
const SYNTAX_LABELS: Record<SyntaxKey, string> = {
  syntaxKeyword: 'Keywords',
  syntaxString: 'Strings',
  syntaxNumber: 'Numbers',
  syntaxFunction: 'Functions',
  syntaxType: 'Types',
  syntaxProperty: 'Properties',
  syntaxComment: 'Comments',
}
const SAMPLE = "// Size the battery bank\nconst load: Watts = sum(panels, 'peak')\nreturn { days: 3, ok: true }"

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'my-theme'

/**
 * Make a theme from three colours. Hatch derives the other forty tokens and
 * nudges anything that would be hard to read, then saves a small JSON file
 * to .hatch/themes/ that works like any community theme.
 */
export function ThemeStudio({ onDone }: { onDone(): void }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const pref = useAppState((s) => s.themePref)
  const [name, setName] = useState('My theme')
  const [appearance, setAppearance] = useState<'light' | 'dark'>(store.state.theme.appearance)
  const [colors, setColors] = useState(STARTS[store.state.theme.appearance])
  const [font, setFont] = useState<'sans' | 'serif' | 'mono'>('sans')
  // Code colors you changed; the rest follow the theme
  const [syntax, setSyntax] = useState<Partial<Record<SyntaxKey, string>>>({})
  const [live, setLive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { name: useId(), bg: useId(), text: useId(), accent: useId() }
  const prefAtStart = useRef(pref)
  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => nameRef.current?.focus(), [])

  // While a hex is half typed, keep using the last colour that worked
  const lastGood = useRef(colors)
  const usable = useMemo(() => {
    const ok = (k: keyof typeof colors) => (isSafeTokenValue(k, colors[k]) && !!parseColor(colors[k]) ? colors[k] : lastGood.current[k])
    const next = { bg: ok('bg'), text: ok('text'), accent: ok('accent') }
    lastGood.current = next
    return next
  }, [colors])
  const syntaxOk = useMemo(() => Object.fromEntries(Object.entries(syntax).filter(([k, v]) => isSafeTokenValue(k, v) && !!parseColor(v))), [syntax])
  const theme: Theme = useMemo(
    () => deriveTheme({ id: slug(name), name: name.trim() || 'My theme', appearance, tokens: { ...usable, ...syntaxOk }, fonts: { text: font } }),
    [name, appearance, usable, syntaxOk, font],
  )
  const issues = checkTheme(theme)
  // What the repair pass changed: the text colour you picked vs what is used
  const adjusted = theme.tokens.text.toLowerCase() !== usable.text.toLowerCase() || contrast(usable.text, usable.bg) < 4.5

  // "Try it on the app": apply live, put the old theme back when done
  useEffect(() => {
    // Drawn as the app draws it, so More contrast stays on while you try it
    if (live) applyTheme(withContrast(theme, store.state.contrastPref))
  }, [live, theme, store])
  useEffect(() => () => store.setTheme(prefAtStart.current), [store])

  const setColor = (k: keyof typeof colors, v: string) => setColors((c) => ({ ...c, [k]: v }))
  const valid = (k: keyof typeof colors) => !!parseColor(colors[k]) && isSafeTokenValue(k, colors[k])
  const allValid = valid('bg') && valid('text') && valid('accent')
  const swatch = (k: keyof typeof colors, label: string, help: string) => {
    const ok = valid(k)
    return (
      <div className="h-studio-color">
        <label htmlFor={ids[k]}>{label}</label>
        <span className="h-studio-pick">
          <input type="color" className="h-input" aria-label={`${label} picker`} value={/^#[0-9a-f]{6}$/i.test(usable[k]) ? usable[k] : '#000000'} onChange={(e) => setColor(k, e.target.value)} />
          <input id={ids[k]} className="h-input" value={colors[k]} spellCheck={false} onChange={(e) => setColor(k, e.target.value.trim())} aria-describedby={`${ids[k]}-h`} aria-invalid={!ok} />
        </span>
        <small id={`${ids[k]}-h`} className={ok ? '' : 'invalid'}>
          {ok ? help : 'Use a hex colour like #2f6fdb.'}
        </small>
      </div>
    )
  }

  const save = async () => {
    if (!vault || !allValid) return
    setError(null)
    try {
      const id = slug(name)
      // Save what the preview shows, including a lifted text colour
      const json = {
        id,
        name: name.trim() || 'My theme',
        author: store.state.account.user?.name || undefined,
        appearance,
        tokens: { ...usable, text: theme.tokens.text, ...syntaxOk },
        fonts: { text: font },
      }
      await vault.fs.writeText(`.hatch/themes/${id}.json`, JSON.stringify(json, null, 2) + '\n')
      await store.loadVaultThemes(vault)
      prefAtStart.current = id
      store.setTheme(id, { animate: true })
      store.notify(`Saved “${json.name}”. It's in .hatch/themes/${id}.json`)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const k = theme.tokens
  const previewStyle = themeToCss(theme) as CSSProperties

  return (
    <section className="h-studio" aria-labelledby={`${ids.name}-t`}>
      <div className="h-studio-form">
        <h3 className="h-studio-title" id={`${ids.name}-t`}>
          Make a theme
        </h3>
        <div className="h-field">
          <label htmlFor={ids.name}>Name</label>
          <input ref={nameRef} id={ids.name} className="h-input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="h-studio-row">
          <span className="h-studio-label">Appearance</span>
          <Segmented
            label="Appearance"
            value={appearance}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            onChange={(a) => {
              setAppearance(a)
              setColors((c) => ({ ...STARTS[a], accent: c.accent }))
            }}
          />
        </div>
        {swatch('bg', 'Background', 'The page.')}
        {swatch('text', 'Text', 'Headings and body. Hatch derives the softer greys from it.')}
        {swatch('accent', 'Accent', 'Links, buttons, selection and the caret.')}
        <div className="h-studio-row">
          <span className="h-studio-label">Note font</span>
          <Segmented
            label="Note font"
            value={font}
            options={[
              { value: 'sans', label: 'Sans' },
              { value: 'serif', label: 'Serif' },
              { value: 'mono', label: 'Mono' },
            ]}
            onChange={(v) => setFont(v)}
          />
        </div>
        <details className="h-studio-code">
          <summary>Code colors</summary>
          <p className="h-studio-hint">They follow your theme until you change one. Hatch keeps each readable on the code background.</p>
          <div className="h-studio-code-grid">
            {SYNTAX_KEYS.map((key) => {
              const value = syntax[key] ?? theme.tokens[key]
              const bad = syntax[key] !== undefined && !syntaxOk[key]
              return (
                <label key={key} className="h-studio-code-row">
                  <span>{SYNTAX_LABELS[key]}</span>
                  <input
                    type="color"
                    className="h-input"
                    aria-label={`${SYNTAX_LABELS[key]} color`}
                    value={/^#[0-9a-f]{6}$/i.test(theme.tokens[key]) ? theme.tokens[key] : '#000000'}
                    onChange={(e) => setSyntax((x) => ({ ...x, [key]: e.target.value }))}
                  />
                  <input
                    className="h-input"
                    value={value}
                    spellCheck={false}
                    aria-label={`${SYNTAX_LABELS[key]} hex`}
                    aria-invalid={bad}
                    onChange={(e) => setSyntax((x) => ({ ...x, [key]: e.target.value.trim() }))}
                  />
                </label>
              )
            })}
          </div>
          {Object.keys(syntax).length > 0 && (
            <button type="button" className="h-btn ghost sm" onClick={() => setSyntax({})}>
              Use the theme's code colors
            </button>
          )}
        </details>
        <div className="h-studio-row">
          <span className="h-studio-label" id={`${ids.name}-live`}>
            Try it on the whole app
          </span>
          <Switch label="Try it on the whole app" checked={live} onChange={(v) => (setLive(v), v ? applyTheme(withContrast(theme, store.state.contrastPref)) : store.setTheme(prefAtStart.current))} />
        </div>
        <div className="h-studio-footer">
          <p className={`h-studio-check ${issues.length || !allValid ? 'warn' : 'ok'}`} role="status">
            <Icon name={issues.length || !allValid ? 'alert' : 'checkCircle'} size={14} />
            {!allValid
              ? 'Fix the highlighted colour to save. The preview uses the last colour that worked.'
              : issues.length
                ? `${issues.length} pairs are still hard to read: ${issues.map((i) => i.pair).join(', ')}.`
                : adjusted
                  ? `Your text colour was too dim on this background. Hatch uses ${theme.tokens.text} instead.`
                  : 'Readable everywhere (WCAG AA).'}
          </p>
          {error && (
            <p className="h-form-error" role="alert">
              <Icon name="alert" size={14} /> {error}
            </p>
          )}
          <div className="h-row-actions">
            <button type="button" className="h-btn primary" aria-disabled={!allValid} onClick={() => void save()}>
              Save theme
            </button>
            <button type="button" className="h-btn ghost" onClick={onDone}>
              Cancel
            </button>
          </div>
        </div>
      </div>

      <div className="h-studio-preview" style={{ ...previewStyle, background: k.bg, color: k.text }} aria-hidden>
        <div className="h-sp-side" style={{ background: k.bgSubtle, borderColor: k.border }}>
          <span className="h-sp-vault">
            <i style={{ background: k.accent }} /> Vault
          </span>
          <span className="h-sp-item">Journal</span>
          <span className="h-sp-item active" style={{ background: k.surfaceActive }}>
            Cabin
          </span>
          <span className="h-sp-item">Reading</span>
        </div>
        <div className="h-sp-main" style={{ fontFamily: 'var(--h-font-text)' }}>
          <span className="h-sp-h1">Cabin build</span>
          <span className="h-sp-p" style={{ color: k.text }}>
            A small off-grid house. See the <u style={{ color: k.link, textDecorationColor: k.accentBorder }}>site plan</u> and{' '}
            <span className="h-sp-tag" style={{ background: k.tagBg, color: k.tag }}>
              #build
            </span>
          </span>
          <span className="h-sp-muted" style={{ color: k.textMuted }}>
            Updated today · 3 backlinks
          </span>
          <code className="h-sp-code" style={{ background: k.codeBg, color: k.codeText }}>
            budget = land + shell
          </code>
          <pre className="h-sp-pre" style={{ background: k.codeBg, borderColor: k.border, color: k.text }}>
            {tokenize(SAMPLE, 'ts').map((t, i) =>
              t.kind ? (
                <span key={i} style={{ color: k[`syntax${t.kind[0]!.toUpperCase()}${t.kind.slice(1)}` as SyntaxKey] }}>
                  {t.text}
                </span>
              ) : (
                t.text
              ),
            )}
          </pre>
          <span className="h-sp-callout" style={{ background: k.infoBg, borderColor: k.infoBorder }}>
            <b style={{ color: k.info }}>Note</b> Solar faces south.
          </span>
          <span className="h-sp-btns">
            <span className="h-sp-btn" style={{ background: k.accent, color: k.accentFg }}>
              Save
            </span>
            <span className="h-sp-btn ghost" style={{ borderColor: k.borderControl, color: k.text }}>
              Cancel
            </span>
          </span>
        </div>
      </div>
    </section>
  )
}
