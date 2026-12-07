import { wireMore } from '@hatch/blocks'
import { whenDrawn } from '@hatch/editor'
import type { Platform } from '@hatch/platform'
import { createRoot } from 'react-dom/client'
import { HatchApp } from './App.tsx'
import { panelCodeAtStart } from './deferred.ts'
import { restoreScrolls } from './lastFrame.ts'
import { keepInviteFromAddress } from './inviteLink.ts'
import { type AccountClient, Store } from './store.ts'

/** The live app counts as drawn once its page hasn't changed for this long (math, diagrams and charts draw a moment after the note) */
const QUIET_MS = 150
/** The last frame goes after this long whatever happens, so a slow vault or a busy page never hides the live app for long */
const MAX_MS = 3000

/**
 * Put the app on the page. When the page is showing the last frame (boot.ts),
 * the live app opens and draws underneath it, and the frame goes once the
 * app's page has settled, in one step. A reload never shows a blank page or a
 * half-drawn one (math or charts before their styles, a diagram still drawing).
 */
export function mountHatch(el: HTMLElement, platform: Platform, account?: AccountClient) {
  // Before the router touches the address: an invite link's code waits for Account and sync, through sign-in
  keepInviteFromAddress()
  // Show more under long lists, wherever a component is drawn: notes, embeds, canvas cards, the chat
  wireMore(document)
  const root = createRoot(el)
  const store = new Store(platform, account ?? null)
  const draw = () => root.render(<HatchApp platform={platform} account={account} store={store} />)
  // A side panel open at start whose screen loads separately: in before the first paint (it's small), so the app paints once
  const panel = panelCodeAtStart(new URLSearchParams(location.search).get('panel') ?? store.state.panel)
  if (panel) {
    const cap = new Promise((resolve) => {
      setTimeout(resolve, 1000)
    })
    void Promise.race([panel, cap]).finally(draw)
  } else draw()
  sourceOverlayOnDemand(store)
  const cover = document.querySelector<HTMLElement>('.h-last-frame')
  // What was open when the page loaded is drawn: from now on a panel that opens slides in as usual.
  // A panel already on screen is marked first: taking the class off alone would start its slide-in
  // then, since CSS starts an animation as soon as an element's animation stops being none
  const opened = () =>
    requestAnimationFrame(() => {
      for (const el of document.querySelectorAll<HTMLElement>('.h-rightpanel')) el.dataset.hOpened = ''
      document.documentElement.classList.remove('h-opening')
    })
  if (!cover) {
    void store
      .init()
      .then(() => drawn(el))
      .finally(opened)
    return root
  }
  const inputs = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const

  let gone = false
  const reveal = () => {
    if (gone) return
    gone = true
    clearTimeout(cap)
    for (const e of inputs) removeEventListener(e, reveal, true)
    // Scrolled where the frame was, in the same step, so nothing moves
    try {
      restoreScrolls(el, JSON.parse(cover.dataset.scrolls ?? '[]'))
    } catch {}
    cover.remove()
    for (const s of document.head.querySelectorAll('style[data-last-frame]')) s.remove()
    opened()
  }
  const cap = setTimeout(reveal, MAX_MS)
  // Someone is already clicking, typing or scrolling: show them the live app at once
  for (const e of inputs) addEventListener(e, reveal, { capture: true, passive: true })
  void store
    .init()
    .then(() => drawn(el))
    .then(() => document.fonts?.ready)
    .finally(reveal)
  return root
}

/** Resolves once the page has settled and no math or diagram is still drawing (they load their renderers first) */
async function drawn(el: HTMLElement) {
  await settled(el)
  while (await whenDrawn()) await settled(el)
}

/** Resolves once nothing in `el` has changed for QUIET_MS */
function settled(el: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let quiet = setTimeout(done, QUIET_MS)
    const watch = new MutationObserver(() => {
      clearTimeout(quiet)
      quiet = setTimeout(done, QUIET_MS)
    })
    watch.observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
    function done() {
      watch.disconnect()
      resolve()
    }
  })
}

/**
 * On the dev server, Option+Shift loads the source overlay (devSource.ts). Only
 * the dev server marks elements with data-src, so a build never loads it.
 */
function sourceOverlayOnDemand(store: Store) {
  const key = (e: KeyboardEvent) => {
    if (!e.altKey || !e.shiftKey) return
    // Looked for once: a build has no data-src, and stops listening after the first try
    removeEventListener('keydown', key, true)
    if (document.querySelector('[data-src]')) void import('./devSource.ts').then((m) => m.installSourceOverlay(store, true))
  }
  addEventListener('keydown', key, true)
}
