import type { Store } from './store.ts'

/** What one Back press closes. The first match wins. */
export type BackTarget = 'floating' | 'settings' | 'dialog' | 'panel' | 'sidebar' | 'peek' | 'history' | 'exit'

/** What is open right now. `narrow` means the sidebar and panel are sheets. */
export interface BackLayers {
  floating: boolean
  settingsPage: boolean
  dialog: boolean
  panel: boolean
  sidebar: boolean
  peek: boolean
  history: boolean
  narrow: boolean
}

/**
 * The topmost thing Back should close.
 * A menu or popover, then a settings page, then a dialog, then a phone sheet,
 * then a peek, then history. On a wide window the sidebar and panel are the
 * layout, so Back leaves them and uses history.
 */
export function backTarget(layers: BackLayers): BackTarget {
  if (layers.floating) return 'floating'
  if (layers.settingsPage) return 'settings'
  if (layers.dialog) return 'dialog'
  if (layers.narrow && layers.panel) return 'panel'
  if (layers.narrow && layers.sidebar) return 'sidebar'
  if (layers.peek) return 'peek'
  if (layers.history) return 'history'
  return 'exit'
}

const FLOATING = '.h-menu, .h-popover, .h-slash'

function shown(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement) || el.hidden) return false
  if (typeof getComputedStyle !== 'function') return true
  const style = getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

function topFloating(doc: Document): HTMLElement | null {
  const all = [...doc.querySelectorAll(FLOATING)].filter(shown)
  return all[all.length - 1] ?? null
}

function closeFloating(el: HTMLElement, doc: Document) {
  const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  // The slash menu only hears Escape through the editor
  const target = el.classList.contains('h-slash') ? doc.querySelector('.ProseMirror') : el
  target?.dispatchEvent(key)
}

function topDialog(doc: Document): HTMLDialogElement | null {
  try {
    const modal = doc.querySelector('dialog:modal')
    if (modal instanceof HTMLDialogElement) return modal
  } catch {
    // An engine that does not know :modal falls through to the last open dialog
  }
  const open = [...doc.querySelectorAll('dialog[open]')]
  const last = open[open.length - 1]
  return last instanceof HTMLDialogElement ? last : null
}

/** Close the top layer. True when something closed, so the shell does not leave the app. */
export function runBack(store: Store, doc: Document): boolean {
  const narrow = typeof innerWidth === 'number' && innerWidth < 760
  const target = backTarget({
    floating: !!topFloating(doc),
    settingsPage: !!doc.querySelector('.h-settings-layout.page-open'),
    dialog: !!topDialog(doc),
    panel: !!store.state.panel,
    sidebar: store.state.sidebarOpen,
    peek: !!store.state.peek,
    history: store.state.back.length > 0,
    narrow,
  })
  if (target === 'floating') {
    const el = topFloating(doc)
    if (el) closeFloating(el, doc)
    return true
  }
  if (target === 'settings') {
    doc.querySelector<HTMLButtonElement>('.h-settings-layout.page-open .h-settings-back')?.click()
    return true
  }
  if (target === 'dialog') {
    topDialog(doc)?.close()
    return true
  }
  if (target === 'panel') {
    store.showPanel(null)
    return true
  }
  if (target === 'sidebar') {
    store.toggleSidebar(false)
    return true
  }
  if (target === 'peek') {
    store.set({ peek: null })
    return true
  }
  if (target === 'history') {
    store.goBack()
    return true
  }
  return false
}
