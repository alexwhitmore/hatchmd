import { openSendTo } from './ai/sendTo.ts'
import { copyTasks } from './taskList.ts'
import { exportDeck, exportNote, presentNote } from './deferred.ts'
import { activeIsDeck, makeDeck } from './slidesPanel.tsx'
import { CANDIDATES, isCandidate } from './candidate.ts'
import { pullInbox } from './inbox.ts'
import type { Store } from './store.ts'
import { sidebarCards } from './guides.ts'
import { boardFolder, isBoard, isSessions, sessionsHere } from './views.ts'

/**
 * Toggle sidebar's shortcut. On a Mac it is ⌃⌘S, the one Finder, Mail and Notes
 * use: ⌘\\ is 1Password's fill shortcut, which takes the key before the app sees it.
 * Elsewhere Ctrl+\\ is 1Password's too, so it is Ctrl+Shift+\\
 */
export const sidebarHotkey = (store: Pick<Store, 'platform'>) => (store.platform.os === 'mac' || store.platform.os === 'ios' ? 'Ctrl-Mod-s' : 'Mod-Shift-\\')

export interface AppCommand {
  id: string
  title: string
  icon: string
  hotkey?: string
  /** Leave it out of the palette when this returns false */
  when?: () => boolean
  /** Its shortcut also works while a dialog (Settings, say) is open */
  anywhere?: boolean
  run(): void
}

/** Stands in for the editor's commands while listing, so commands that need an open note are listed too */
const LISTING = new Proxy({}, { get: () => () => false })

/**
 * Commands the app itself provides. Plugins add theirs through the plugin API.
 * `listing` (Settings, Hotkeys) includes the ones that only work in a note, a table or a block, whatever is open now
 */
export function appCommands(store: Store, listing = false): AppCommand[] {
  const s = store.state
  const cmds: AppCommand[] = [
    { id: 'app:new', title: 'New note', icon: 'plus', hotkey: 'Mod-n', run: () => void store.newNote() },
    ...(s.features.canvas ? [{ id: 'app:new-canvas', title: 'New canvas', icon: 'canvas', run: () => void store.newCanvas() }] : []),
    ...(s.features.collections ? [{ id: 'app:new-base', title: 'New collection', icon: 'base', run: () => void store.newBase() }] : []),
    {
      id: 'app:board',
      title: 'Open this folder as a board',
      icon: 'list',
      run: () => {
        const p = store.state.activePath
        const folder = isSessions(p) ? '' : isBoard(p) ? boardFolder(p) : p?.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
        if (folder) store.openBoard(folder)
        else store.notify('Open a note inside a folder first.')
      },
    },
    // Sites send form responses and job applications here, unless Publishing is turned off (Settings, Features)
    ...(s.features.publish ? inboxCommands(store) : []),
    { id: 'app:search', title: 'Search notes', icon: 'search', hotkey: 'Mod-k', anywhere: true, run: () => store.openPalette() },
    { id: 'app:sidebar', title: 'Toggle sidebar', icon: 'sidebar', hotkey: sidebarHotkey(store), anywhere: true, run: () => store.toggleSidebar() },
    { id: 'note:duplicate', title: 'Duplicate note', icon: 'copy', run: () => void (store.state.activePath && store.duplicateNote(store.state.activePath)) },
    {
      id: 'note:lock',
      title: s.activeLocked ? 'Unlock note' : 'Lock note',
      icon: 'lock',
      run: () => void (store.state.activePath?.endsWith('.md') && store.setLocked(store.state.activePath, !store.state.activeLocked)),
    },
    { id: 'note:copy-tasks', title: 'Copy open tasks as a list', icon: 'copy', hotkey: 'Mod-Shift-c', when: () => !!store.activeFile()?.endsWith('.md'), run: () => copyTasks(store) },
    { id: 'note:move', title: 'Move note to a folder', icon: 'folder', run: () => dispatchEvent(new Event('hatch:move-note')) },
    { id: 'app:focus-tree', title: 'Reveal note in sidebar', icon: 'folder', hotkey: 'Mod-Shift-e', run: () => dispatchEvent(new Event('hatch:focus-tree')) },
    { id: 'app:outline', title: 'Toggle outline', icon: 'list', hotkey: 'Mod-Shift-o', run: () => store.togglePanel('outline:outline') },
    ...(s.features.ai
      ? [
          { id: 'app:chat', title: 'Open chat', icon: 'chat', hotkey: 'Mod-j', run: () => store.ai.show() },
          { id: 'app:new-chat', title: 'New chat', icon: 'chat', run: () => store.ai.show(true) },
          { id: 'app:ai-settings', title: 'AI settings', icon: 'chat', run: () => store.openSettings('ai') },
          { id: 'note:send-to-ai', title: 'Send to AI', icon: 'send', hotkey: 'Mod-Shift-j', when: () => !!store.activeFile()?.endsWith('.md'), run: () => openSendTo(store) },
        ]
      : []),
    ...guideCommands(store),
    { id: 'app:settings', title: 'Open settings', icon: 'settings', hotkey: 'Mod-,', run: () => store.openSettings() },
    {
      id: 'app:dark',
      title: s.theme.appearance === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      icon: s.theme.appearance === 'dark' ? 'sun' : 'moon',
      hotkey: 'Mod-Shift-l',
      run: () => store.toggleDark(),
    },
    { id: 'app:themes', title: 'Change theme', icon: 'palette', run: () => store.openSettings('appearance') },
    ...(s.features.publish ? [{ id: 'app:publish', title: 'Publish this vault as a site', icon: 'open', run: () => store.openSettings('publish') }] : []),
    { id: 'app:new-from-template', title: 'New note from template', icon: 'copy', run: () => store.openTemplatePicker('new') },
    { id: 'app:template-gallery', title: 'Browse template gallery', icon: 'copy', run: () => store.set({ galleryOpen: true }) },
    { id: 'app:insert-template', title: 'Insert template', icon: 'copy', run: () => store.openTemplatePicker('insert') },
    { id: 'app:import', title: 'Import notes', icon: 'open', run: () => store.set({ importOpen: true }) },
    { id: 'app:export-docx', title: 'Export note as Word', icon: 'file', run: () => void exportNote(store, 'docx') },
    { id: 'app:export-pdf', title: 'Export note as PDF', icon: 'open', run: () => void exportNote(store, 'pdf') },
    ...(s.features.slides
      ? [
          { id: 'app:present', title: 'Present as slides', icon: 'presentation', run: () => void presentNote(store) },
          {
            id: 'app:make-deck',
            title: 'Turn into slides',
            icon: 'presentation',
            when: () => !!store.state.activePath?.endsWith('.md') && !activeIsDeck(store),
            run: () => void (store.state.activePath && makeDeck(store, store.state.activePath)),
          },
          { id: 'app:export-pptx', title: 'Export slides as PowerPoint', icon: 'file', run: () => void exportDeck(store, 'pptx') },
          { id: 'app:export-slides-pdf', title: 'Export slides as PDF', icon: 'open', run: () => void exportDeck(store, 'pdf') },
        ]
      : []),
    { id: 'app:plugins', title: 'Manage plugins', icon: 'puzzle', run: () => store.openSettings('plugins') },
    { id: 'app:back', title: 'Go back', icon: 'back', hotkey: 'Mod-Alt-ArrowLeft', run: () => store.goBack() },
    { id: 'app:forward', title: 'Go forward', icon: 'forward', hotkey: 'Mod-Alt-ArrowRight', run: () => store.goForward() },
  ]
  // Folding, while a note is open
  const fold = foldCommands(store) ?? (listing ? (LISTING as FoldCommands) : null)
  if (fold) {
    cmds.push(
      { id: 'note:fold', title: 'Fold section', icon: 'chevronDown', hotkey: 'Mod-Alt-[', run: () => void fold.foldSection() },
      { id: 'note:unfold', title: 'Unfold section', icon: 'chevron', hotkey: 'Mod-Alt-]', run: () => void fold.unfoldSection() },
      { id: 'note:fold-all', title: 'Fold all sections', icon: 'chevronDown', run: () => void fold.foldAll() },
      { id: 'note:unfold-all', title: 'Unfold all sections', icon: 'chevron', run: () => void fold.unfoldAll() },
    )
  }
  // Blocks: the caret's block (its list item, in a list)
  const block = blockCommands(store) ?? (listing ? (LISTING as BlockCommands) : null)
  if (block) {
    cmds.push(
      // No app-wide hotkey: Mod-Shift-Up and Down belong to the editor's own keymap, so they never fire from a text field elsewhere
      { id: 'block:move-up', title: 'Move block up', icon: 'sort', run: () => void block.moveBlock(-1) },
      { id: 'block:move-down', title: 'Move block down', icon: 'sort', run: () => void block.moveBlock(1) },
      { id: 'block:duplicate', title: 'Duplicate block', icon: 'copy', run: () => void block.duplicateBlock() },
      { id: 'block:delete', title: 'Delete block', icon: 'trash', run: () => void block.deleteBlock() },
    )
  }
  // Table commands, only while the caret is in a table
  const table = tableCommands(store) ?? (listing ? (LISTING as TableCommands) : null)
  if (table) {
    const t = (id: string, title: string, run: (c: TableCommands) => unknown, icon = 'table'): AppCommand => ({ id: `table:${id}`, title, icon, run: () => void run(table) })
    cmds.push(
      t('row-above', 'Table: insert row above', (c) => c.addRowBefore()),
      t('row-below', 'Table: insert row below', (c) => c.addRowAfter()),
      t('column-left', 'Table: insert column left', (c) => c.addColumnBefore()),
      t('column-right', 'Table: insert column right', (c) => c.addColumnAfter()),
      t('move-row-up', 'Table: move row up', (c) => c.moveRow(-1)),
      t('move-row-down', 'Table: move row down', (c) => c.moveRow(1)),
      t('move-column-left', 'Table: move column left', (c) => c.moveColumn(-1)),
      t('move-column-right', 'Table: move column right', (c) => c.moveColumn(1)),
      t('duplicate-row', 'Table: duplicate row', (c) => c.duplicateRow(), 'copy'),
      t('duplicate-column', 'Table: duplicate column', (c) => c.duplicateColumn(), 'copy'),
      t('sort-az', 'Table: sort column A to Z', (c) => c.sortColumn(1), 'sort'),
      t('sort-za', 'Table: sort column Z to A', (c) => c.sortColumn(-1), 'sort'),
      t('align-left', 'Table: align column left', (c) => c.setColumnAlign('left')),
      t('align-center', 'Table: align column center', (c) => c.setColumnAlign('center')),
      t('align-right', 'Table: align column right', (c) => c.setColumnAlign('right')),
      t('delete-row', 'Table: delete row', (c) => c.deleteRow(), 'trash'),
      t('delete-column', 'Table: delete column', (c) => c.deleteColumn(), 'trash'),
      t('delete-table', 'Table: delete table', (c) => c.deleteTable(), 'trash'),
    )
  }
  // Hiring: email the candidate whose note is open
  const open = s.activePath ? s.vault?.get(s.activePath) : null
  if (isCandidate(open) && s.features.publish) cmds.push({ id: 'careers:email', title: 'Email candidate', icon: 'mail', run: () => store.set({ emailCandidate: open.path }) })
  if (isCandidate(open) && s.features.publish) cmds.push({ id: 'careers:delete', title: 'Delete candidate for good', icon: 'trash', run: () => store.set({ deleteCandidates: [open.path] }) })
  // Desktop: what coding agents on this computer did, unless Agent sessions is turned off (Settings, Features)
  if (s.features.sessions && store.platform.sessions) {
    cmds.push({ id: 'sessions:board', title: 'Open agent sessions board', icon: 'board', run: () => store.openSessions({ tab: 'board' }) })
    cmds.push({ id: 'sessions:all', title: 'Search agent sessions', icon: 'command', run: () => store.openSessions({ tab: 'all' }) })
    cmds.push({ id: 'sessions:corrections', title: 'Review agent corrections', icon: 'command', run: () => store.openSessions({ tab: 'corrections' }) })
    cmds.push({ id: 'sessions:usage', title: 'See agent usage', icon: 'command', run: () => store.openSessions({ tab: 'usage' }) })
  } else if (s.features.sessions && sessionsHere(store.platform)) cmds.push({ id: 'sessions:board', title: 'Open agent sessions', icon: 'board', run: () => store.openSessions() })
  // Desktop: the quick capture box, also a shortcut in any app (Settings, Hotkeys)
  if (store.platform.capture?.open) cmds.push({ id: 'app:capture', title: 'Quick capture to Inbox', icon: 'plus', run: () => store.platform.capture?.open?.() })
  if (store.platform.pickVault) cmds.push({ id: 'app:vault', title: 'Open another vault', icon: 'open', run: () => void store.pickVault() })
  // Desktop: one command per vault in the list, so each can have its own shortcut (Settings, Hotkeys)
  if (store.platform.vaults) {
    cmds.push({ id: 'app:vaults', title: 'Switch vault', icon: 'folder', hotkey: 'Mod-Alt-v', run: () => store.openPalette('>Switch to ') })
    for (const v of s.vaults)
      if (listing || (!v.open && !v.missing))
        cmds.push({ id: `app:vault:${v.path}`, title: `Switch to ${v.name}`, icon: 'folder', run: () => store.attempt(() => store.savedVaults.switchTo(v.path), `"${v.name}" could not be opened.`) })
  }
  if (store.accountClient) cmds.push({ id: 'app:account', title: s.account.user ? 'Account and sync' : 'Sign in to sync', icon: 'user', run: () => store.openSettings('account') })
  return cmds
}

/** The editor's table commands (the Table extension in @hatch/editor) */
interface TableCommands {
  addRowBefore(): boolean
  addRowAfter(): boolean
  addColumnBefore(): boolean
  addColumnAfter(): boolean
  deleteRow(): boolean
  deleteColumn(): boolean
  deleteTable(): boolean
  moveRow(dir: -1 | 1): boolean
  moveColumn(dir: -1 | 1): boolean
  duplicateRow(): boolean
  duplicateColumn(): boolean
  sortColumn(dir: 1 | -1): boolean
  setColumnAlign(align: 'left' | 'center' | 'right' | null): boolean
}

/** The editor's block commands (the BlockHandles extension in @hatch/editor) */
interface BlockCommands {
  moveBlock(dir: -1 | 1): boolean
  duplicateBlock(): boolean
  deleteBlock(): boolean
}

/** The block commands of the open note, when it can be edited. Null otherwise */
function blockCommands(store: Store): BlockCommands | null {
  const ed = store.editor
  if (!ed || ed.view.isDestroyed || !ed.view.editable) return null
  const c = ed.commands as Partial<BlockCommands>
  return c.moveBlock && c.duplicateBlock && c.deleteBlock ? (c as BlockCommands) : null
}

/** The editor's folding commands (the Heading extension in @hatch/editor) */
interface FoldCommands {
  foldSection(): boolean
  unfoldSection(): boolean
  foldAll(): boolean
  unfoldAll(): boolean
}

/** The folding commands of the open note. Null when no note is open */
function foldCommands(store: Store): FoldCommands | null {
  const ed = store.editor
  if (!ed || ed.view.isDestroyed) return null
  const c = ed.commands as Partial<FoldCommands>
  return c.foldSection && c.unfoldSection && c.foldAll && c.unfoldAll ? (c as FoldCommands) : null
}

/** The table commands of the open note, when its caret is in a table. Null otherwise */
function tableCommands(store: Store): TableCommands | null {
  const ed = store.editor
  if (!ed || ed.view.isDestroyed || !ed.view.editable) return null
  const { $from } = ed.view.state.selection
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.spec.tableRole === 'table') {
      const c = ed.commands as Partial<TableCommands>
      return c.addRowAfter && c.moveRow && c.setColumnAlign ? (c as TableCommands) : null
    }
  }
  return null
}

/** Bring back a guide that was hidden, while it still has steps to do */
function guideCommands(store: Store): AppCommand[] {
  const cards = sidebarCards(store)
  return cards.defs.flatMap((def) => (cards.restorable(def) ? [{ id: `guide:${def.id}`, title: `Show “${def.title}” in the sidebar`, icon: 'list', run: () => cards.restore(def.id) }] : []))
}

/** Candidates from a careers site, and bringing in what sites sent */
function inboxCommands(store: Store): AppCommand[] {
  return [
    {
      id: 'careers:board',
      title: 'Open candidates',
      icon: 'list',
      run: () => {
        if (store.state.vault?.hasFolder(CANDIDATES)) store.openBoard(CANDIDATES)
        else store.notify('No candidates yet. Applications from your careers site land here.')
      },
    },
    {
      id: 'app:pull-inbox',
      title: 'Bring in form responses and applications',
      icon: 'user',
      run: () =>
        void pullInbox(store).then(
          ({ submissions, applications }) => {
            const parts = [
              submissions && `${submissions} ${submissions === 1 ? 'response' : 'responses'}`,
              applications && `${applications} ${applications === 1 ? 'application' : 'applications'}`,
            ].filter(Boolean)
            store.notify(parts.length ? `Brought in ${parts.join(' and ')}.` : 'Nothing new.')
          },
          (e) => store.notify(`Couldn't check for new responses: ${(e as Error).message}`, 'error'),
        ),
    },
  ]
}
