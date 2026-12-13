import type { SavedVault } from '@hatch/platform'
import type { Peer } from '@hatch/live'
import type { ContrastPreference, Theme } from '@hatch/theme'
import type { TreeNode, Vault } from '@hatch/vault'
import type { CloudState } from '../cloud.ts'
import type { Features } from '../features.ts'
import type { HotkeyOverrides } from '../hotkeys.ts'
import type { PresentDeck } from '../present.ts'
import type { FolderChoice } from '../treeFolder.ts'

// The app's state and the types around it. The store (store.ts) holds one AppState and changes it with `set`.

export interface Toast {
  id: number
  message: string
  kind: 'info' | 'warning' | 'error'
  /** Stays until dismissed */
  sticky?: boolean
  action?: { label: string; run(): void }
}

export interface AccountUser {
  id: string
  email: string
  name: string
  image?: string | null
  /** Sign-in asks for a code from an authenticator app too */
  twoStep?: boolean
  /** The account's plan, on servers that charge for plans */
  billing?: AccountBilling | null
}

interface PlanInfo {
  id: string
  title: string
  /** Cents per month, in US dollars */
  price: number
  blurb: string
  features: string[]
}

interface AccountBilling {
  plan: string
  /** `free`, or the paid plan's status (`active`, `trialing`, `past_due`) */
  status: string
  renews: number | null
  ends: number | null
  manage: boolean
  plans: PlanInfo[]
}

export interface AccountSession {
  id: string
  agent: string
  createdAt: number
  lastSeen: number
  current: boolean
}

export interface AccountPasskey {
  id: string
  name: string
  createdAt: number
}

/** Accounts are optional. A shell passes a client when a server is configured. */
export interface AccountClient {
  /** Account required before using the app (off by default) */
  required: boolean
  current(): Promise<AccountUser | null>
  /** 'two-step' when the account asks for a code next (verifyTwoStep finishes it) */
  signInEmail(email: string, password: string): Promise<AccountUser | 'two-step'>
  verifyTwoStep?(code: string, kind?: 'app' | 'backup'): Promise<AccountUser>
  signInPasskey?(): Promise<AccountUser>
  passkeysWork?(): boolean
  /** Whether the server traces requests for people who turn it on (Settings, Privacy) */
  tracesRequests?(): boolean
  /** Two-step sign-in, signed-in devices and passkeys (Settings, Account, Security) */
  startTwoStep?(password: string): Promise<{ uri: string; secret: string; backupCodes: string[] }>
  confirmTwoStep?(code: string): Promise<void>
  stopTwoStep?(password: string): Promise<void>
  newBackupCodes?(password: string): Promise<string[]>
  sessions?(): Promise<AccountSession[]>
  signOutSession?(id: string): Promise<void>
  signOutOthers?(): Promise<void>
  passkeys?(): Promise<AccountPasskey[]>
  addPasskey?(name: string, password: string): Promise<void>
  resetSignIn?(): void
  /** Single sign-on (web only): the address that starts it, and the answer it brings back to the page */
  ssoWorks?(): boolean
  ssoAddress?(email: string): Promise<string>
  ssoReturned?(): { code: string } | { error: string } | null
  finishSso?(code: string): Promise<AccountUser>
  removePasskey?(id: string): Promise<void>
  signUpEmail(name: string, email: string, password: string): Promise<AccountUser>
  /** Email a link to set a new password (throws code RESET_PASSWORD_DISABLED when the server can't email) */
  requestPasswordReset?(email: string): Promise<void>
  /** Change the password while signed in. Other devices are signed out. */
  changePassword?(currentPassword: string, newPassword: string): Promise<void>
  sendMagicLink?(email: string): Promise<void>
  signOut(): Promise<void>
  /** Delete the account and everything on the server. Present when the server allows it. */
  deleteAccount?(password: string): Promise<void>
  /** Signed-in request to the server. Present when the server offers sync. */
  request?(path: string, init?: RequestInit): Promise<Response>
  /** The server's address */
  baseUrl?: string
  /** A page to pay for a plan. Present when the server charges for plans. */
  checkout?(plan: string, returnTo?: string): Promise<string>
  /** A page to change plan, cancel or update the card */
  billingPortal?(returnTo?: string): Promise<string>
}

export interface EditorPrefs {
  fontSize: number
  width: 'narrow' | 'default' | 'wide' | 'full'
  font: 'theme' | 'sans' | 'serif' | 'mono'
  statusBar: boolean
  spellcheck: boolean
  /** The sidebar lists the notes opened last */
  recents: boolean
  /** Shortcuts changed in Settings, Hotkeys, by command id (see hotkeys.ts) */
  hotkeys: HotkeyOverrides
}

export const DEFAULT_PREFS: EditorPrefs = { fontSize: 16, width: 'default', font: 'theme', statusBar: true, spellcheck: true, recents: false, hotkeys: {} }

export interface AppState {
  ready: boolean
  vault: Vault | null
  vaultName: string
  vaultLocation: string
  /** Desktop: the vaults to switch between, the open one among them (store/vaults.ts) */
  vaults: SavedVault[]
  tree: TreeNode[]
  /** Bumps whenever the index changes, to refresh derived views */
  indexVersion: number
  /** Goes up when the vault's own components are read again */
  componentsVersion: number
  activePath: string | null
  /** A note the address asked for that this vault doesn't have */
  notFound: string | null
  /** History entries behind and ahead of this one, as addresses. The router keeps them. */
  back: string[]
  forward: string[]
  expanded: Record<string, boolean>
  /** A folder picked in the tree for new items, or null to follow the open note */
  treeFolder: FolderChoice | null
  themePref: string
  /** Contrast setting: follow the system, standard, or more */
  contrastPref: ContrastPreference
  /** The theme as drawn, with more contrast applied when asked for */
  theme: Theme
  sidebarOpen: boolean
  /** Id of the open right-side panel, or null */
  panel: string | null
  paletteOpen: boolean
  paletteQuery: string
  settingsOpen: boolean
  settingsTab: string
  saveState: 'idle' | 'saving' | 'saved' | 'error'
  error: string | null
  toasts: Toast[]
  /** Bumps when a different vault is opened, so per-vault views remount */
  vaultId: number
  /** Bumps when the set of editor extensions changes, so editors rebuild */
  extensionsVersion: number
  /** Per-folder icons, stored in .hatch/icons.json */
  folderIcons: Record<string, string>
  /** Files pinned to the top of the sidebar, from Obsidian's bookmarks */
  favorites: string[]
  /** The notes opened last on this device, newest first */
  recents: string[]
  prefs: EditorPrefs
  /** Whole areas turned on or off in Settings, Features (see features.ts) */
  features: Features
  /** The note header has scrolled out of view (top bar shows the title) */
  scrolled: boolean
  /** A page just made: its title takes focus, ready to name it */
  titleFocus: string | null
  account: { available: boolean; required: boolean; user: AccountUser | null; checked: boolean; skipped: boolean }
  cloud: CloudState
  importOpen: boolean
  /** Send to AI is open: where its menu goes (null: under the note's actions) and the selected text it sends */
  sendTo: { at: { x: number; y: number } | null; selection: string } | null
  /** A candidate note whose Email candidate dialog is open */
  emailCandidate: string | null
  /** Candidate notes waiting for a yes before they're deleted for good */
  deleteCandidates: string[] | null
  /** The template picker is open: to insert into the open note, or to start a new one */
  templatePicker: 'insert' | 'new' | null
  /** The template gallery is open. A category name opens it on that category */
  galleryOpen: boolean | 'Setups'
  /** A note being presented as slides, full screen */
  presenting: PresentDeck | null
  /** The start screen for a new vault: what are you making? */
  welcome: boolean
  /** Settings was opened on a specific page */
  settingsDeep: boolean
  /** People editing the open note with you, when there are any */
  live: { path: string; peers: Peer[]; saving: boolean; state: 'joining' | 'live' | 'offline' } | null
  /** The open note is locked (`locked: true` in its properties): it reads, but doesn't take edits */
  activeLocked: boolean
  /** A note from a collection, open beside it */
  peek: string | null
}

/** Test runs (?e2e) drive a new vault of their own: they get the start screen only when they ask for it (?e2e&welcome) */
export const welcomeHidden = () => {
  const search = typeof location === 'undefined' ? '' : location.search
  return search.includes('e2e') && !/[?&]welcome\b/.test(search)
}
const MOBILE = 760
export const isMobile = () => typeof innerWidth === 'number' && innerWidth < MOBILE
/** The side panel kept on this device. The Git backup history panel became the History panel, which also lists backups */
export const savedPanel = (get: <T>(key: string, fallback: T) => T) => ((p) => (p === 'git-backup:history' ? 'history:history' : p))(get<string | null>('panel', null))
