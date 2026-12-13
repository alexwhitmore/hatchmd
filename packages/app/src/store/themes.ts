import { applyTheme, moreContrast, resolveTheme, wantsMoreContrast, type ContrastPreference, type Theme } from '@hatch/theme'
import type { Store } from '../store.ts'

// How the app draws its theme: the person's pick, the system's light or dark, and contrast

const query = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : null)
const systemDark = query('(prefers-color-scheme: dark)')
const systemMore = query('(prefers-contrast: more)')

/** Call `fn` when the system switches light and dark, or asks for more contrast */
export function onSystemLook(fn: () => void) {
  systemDark?.addEventListener('change', fn)
  systemMore?.addEventListener('change', fn)
}

/** The theme as drawn: the one picked (or the system's light or dark), with more contrast when the person or their system asks for it */
export function drawnTheme(pref: string, contrast: ContrastPreference, themes?: Theme[]): Theme {
  const theme = resolveTheme(pref, !!systemDark?.matches, themes)
  const more = wantsMoreContrast(contrast, !!systemMore?.matches)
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
