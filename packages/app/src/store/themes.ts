import { applyTheme, moreContrast, resolveTheme, wantsMoreContrast, type ContrastPreference, type Theme } from '@hatch/theme'
import type { Store } from '../store.ts'

// How the app draws its theme: the person's pick, the system's light or dark, and contrast

// Asked each time, so a test (or a page) that swaps matchMedia is heard
const query = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : null)
const systemDark = () => query('(prefers-color-scheme: dark)')
const systemMore = () => query('(prefers-contrast: more)')

/** Call `fn` when the system switches light and dark, or asks for more contrast. Returns a function that stops listening */
export function onSystemLook(fn: () => void): () => void {
  const lists = [systemDark(), systemMore()]
  for (const l of lists) l?.addEventListener('change', fn)
  return () => {
    for (const l of lists) l?.removeEventListener('change', fn)
  }
}

/** Whether the app draws with more contrast now: the setting, or the system when it's left to the system */
const contrastWanted = (contrast: ContrastPreference) => wantsMoreContrast(contrast, !!systemMore()?.matches)

/** A theme as it would be drawn with this contrast setting (Theme studio's preview uses it too) */
export const withContrast = (theme: Theme, contrast: ContrastPreference) => (contrastWanted(contrast) ? moreContrast(theme) : theme)

/** The theme as drawn: the one picked (or the system's light or dark), with more contrast when the person or their system asks for it */
export function drawnTheme(pref: string, contrast: ContrastPreference, themes?: Theme[]): Theme {
  const theme = resolveTheme(pref, !!systemDark()?.matches, themes)
  const more = contrastWanted(contrast)
  // The app decides contrast itself, so tokens.css's fallback for pages without it stands aside
  if (typeof document !== 'undefined') document.documentElement.dataset.contrast = more ? 'more' : 'standard'
  return more ? moreContrast(theme) : theme
}

/** Draw a theme and keep the choice */
export function showTheme(store: Store, pref: string, opts: { animate?: boolean }) {
  const theme = drawnTheme(pref, store.state.contrastPref, store.allThemes())
  const doc = document as Document & { startViewTransition?: (fn: () => void) => unknown }
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (opts.animate && doc.startViewTransition && !reduce && theme.id !== store.state.theme.id) doc.startViewTransition(() => applyTheme(theme))
  else applyTheme(theme)
  store.platform.settings.set('theme', pref)
  // The page paints this before any script loads, so a reload never flashes another color. "system" follows the OS on its own
  store.platform.settings.set('paint', pref === 'system' ? null : { bg: theme.tokens.bg, appearance: theme.appearance })
  store.set({ themePref: pref, theme })
}

/** Change the contrast setting and redraw */
export function changeContrast(store: Store, pref: ContrastPreference) {
  store.platform.settings.set('contrast', pref)
  store.set({ contrastPref: pref })
  showTheme(store, store.state.themePref, {})
}
