import { preloadable, withStyles } from './preloadable.ts'

/**
 * Screens whose code loads the first time they open. Each one has a
 * `preload()`, which intent.ts calls when the pointer rests on something that
 * opens it, so the click draws without a loading frame.
 */

/** Collections and boards */
export const BasesView = preloadable(() => import('./components/BasesView.tsx').then((m) => m.BasesView))
/** A collection drawn inside a note (```base) */
export const CollectionEmbed = preloadable(() => import('./components/BasesView.tsx').then((m) => m.CollectionEmbed))
/** A .base file embedded in a note */
export const CollectionFileEmbed = preloadable(() => import('./components/BasesView.tsx').then((m) => m.CollectionFileEmbed))
/** A folder as a board of cards */
export const BoardView = preloadable(() => import('./components/BoardView.tsx').then((m) => m.BoardView))
/** The sign-in form. An app that needs an account fetches it while it checks for one (App.tsx) */
export const SignIn = preloadable(() => import('./components/SignIn.tsx').then((m) => m.SignIn))
/** Canvas boards */
export const CanvasView = preloadable(() => withStyles(import('./components/CanvasView.tsx'), import('./styles/views/canvas.css')).then((m) => m.CanvasView))
/** Desktop only: what coding agents on this computer did */
export const Sessions = preloadable(() =>
  withStyles(import('./components/Sessions.tsx'), Promise.all([import('./styles/views/sessions.css'), import('./styles/views/publish.css')])).then((m) => m.Sessions),
)
export const EmailCandidate = preloadable(() => import('./components/EmailCandidate.tsx').then((m) => m.default))
export const DeleteCandidates = preloadable(() => import('./components/DeleteCandidates.tsx').then((m) => m.default))
