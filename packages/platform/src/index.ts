import type { AddressAdapter } from '@hatch/url-state'
import type { AgentBridge } from '@hatch/ai'
import type { SessionsBridge } from '@hatch/sessions'
import type { FileSystem } from '@hatch/vault'

export type PlatformKind = 'web' | 'desktop' | 'mobile'
export type OS = 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'unknown'

export interface OpenedVault {
  fs: FileSystem
  name: string
  /** Shown in vault switcher, e.g. a folder path */
  location?: string
  /** The vault was just made for this person, the first time the app opened */
  fresh?: boolean
}

/** A vault in the desktop app's list, to switch to in one click */
export interface SavedVault {
  /** The name the person gave it, or its folder's name */
  name: string
  /** Its folder */
  path: string
  /** It is the vault open now */
  open: boolean
  /** Its folder isn't there anymore (moved, renamed, or on a drive that's out) */
  missing: boolean
}

/**
 * Everything shell-specific lives behind this interface. The app never
 * imports Electron, Capacitor, or browser file APIs directly.
 */
export interface Platform {
  kind: PlatformKind
  os: OS
  /**
   * Where the app's address lives. The web uses the real path, desktop and
   * mobile the hash (the default when this is left out). A shell that takes
   * deep links calls `address.open()` with what they ask for.
   */
  address?: AddressAdapter
  /**
   * The link "Copy link" gives for an address (`/Reading/Red-Rising`), one
   * that opens it from anywhere: the phone app's web address when it has one.
   * Left out, the web copies its own address and desktop and mobile copy
   * `hatch://open/...`, which opens the note in the installed app.
   */
  shareLink?(address: string): string
  /**
   * Hatch's example plugins (Chat, Tasks) to turn on in a vault where the
   * person hasn't turned any plugin on yet. A showcase build uses it. Left
   * out, they are listed in Settings, Plugins and start off
   */
  examplePlugins?: string[]
  /** Open the last vault, or a default one. */
  openInitialVault(): Promise<OpenedVault>
  /** Let the user pick a folder. Null if unsupported or cancelled. */
  pickVault?(): Promise<OpenedVault | null>
  /**
   * Desktop: the vaults to switch between, each with a name and its folder. A
   * folder joins the list when `pickVault` opens it. Left out where a vault
   * can't be reopened by its path (web, phone)
   */
  vaults?: {
    list(): Promise<SavedVault[]>
    open(path: string): Promise<OpenedVault>
    rename(path: string, name: string): Promise<void>
    forget(path: string): Promise<void>
  }
  /** Small key-value settings store */
  settings: {
    get<T>(key: string, fallback: T): T
    set(key: string, value: unknown): void
  }
  /** Open an external URL */
  openExternal?(url: string): void
  /**
   * Desktop: open an AI assistant's app with a prompt waiting in it
   * (`claude-cli://open?...`, `codex://new?...`). The shell opens only the
   * links `isAppLink` from `@hatch/ai/sendTo` allows
   */
  openApp?(url: string): void
  /** Desktop: the app has painted with its vault open, so the window can show without a blank frame */
  shown?(): void
  /** Desktop: run before the window closes (e.g. to finish saving) */
  onBeforeClose?(fn: () => Promise<void>): void
  /**
   * Save a file the person asked for (an export) where they choose. False
   * when they cancel. Without it, the app downloads the file through the browser.
   */
  saveFile?(name: string, data: Uint8Array, type: string): Promise<boolean>
  /**
   * Turn a finished HTML page into a PDF and save it where the person
   * chooses. False when they cancel. Without it, the app opens the print dialog.
   */
  savePdf?(name: string, html: string): Promise<boolean>
  /**
   * A safe place for secrets on this device (API keys), outside the vault and
   * outside settings. Desktop: the system keychain. Without it, the app keeps
   * them in this device's browser storage.
   */
  secrets?: {
    get(name: string): Promise<string | null>
    set(name: string, value: string): Promise<void>
    remove(name: string): Promise<void>
    /** Where a secret is kept. `session`: this computer has no keychain, so only in memory until the app closes */
    where?(): Promise<'keychain' | 'session'>
  }
  /** Desktop: run agents installed on this computer (Claude Code, Codex, Gemini CLI) */
  agents?: AgentBridge
  /** Desktop: the sessions coding agents on this computer left (Claude Code, Codex, Grok) */
  sessions?: SessionsBridge
  /**
   * Desktop: quick capture, a shortcut that works in any app and saves to the
   * vault's Inbox note. The shell holds the shortcut, so the app only shows and changes it
   */
  capture?: {
    get(): Promise<CaptureChoice>
    /** A hotkey as Hatch writes it ("Alt-Shift-Space"), null for the one it comes with. `taken` comes back true when another app holds it */
    set(patch: { on?: boolean; hotkey?: string | null }): Promise<CaptureChoice>
    /** Open the capture box now, as the shortcut does */
    open?(): void
  }
  /**
   * Desktop: a file in the open vault changed outside the window (a quick
   * capture). The app reads the folder again. Returns a function that stops listening
   */
  onFilesChanged?(fn: (path: string) => void): () => void
  /** Desktop: the shell is about to write `path` (a quick capture). The app saves what's being typed in it first */
  onBeforeFileChange?(fn: (path: string) => Promise<void>): void
  /**
   * Desktop: plugins' commands and keys on this computer (`ctx.local`). The main
   * process reads the plugin's manifest from the open vault, asks the person to
   * approve its exact command lines in its own dialog, and keeps keys to itself
   */
  local?: LocalBridge
  /** Desktop: the app's own choices about what it sends, kept where the main process reads them at start */
  privacy?: {
    get(): Promise<PrivacyChoices>
    set(patch: Partial<PrivacyChoices>): Promise<void>
    /** The crash report choice now, without waiting. Main keeps it, so there is one copy */
    crashReports?(): boolean
  }
}

/** Quick capture's shortcut as the desktop shell holds it */
export interface CaptureChoice {
  on: boolean
  hotkey: string
  /** Another app holds the shortcut, so it does nothing in Hatch */
  taken: boolean
  /** The shortcut it comes with. Missing in older shells */
  defaultHotkey?: string
}

/**
 * What Hatch sends without being asked each time. Hatch collects no usage
 * data or analytics. Crash reports are off until the person turns them on.
 */
export interface PrivacyChoices {
  /** Send a report when something breaks. Off by default */
  crashReports: boolean
  /** Desktop: look for a new version at start and every few hours. On by default */
  updates: boolean
}

/** Where the web and mobile apps keep the crash report choice. The desktop app keeps it in main */
export const CRASH_REPORTS = 'privacy:crashReports'
/** Whether to send crash reports, asked before each one */
export const crashReportsOn = (): boolean => {
  const desktop = typeof window === 'undefined' ? undefined : (window as { hatch?: { privacy?: { crashReports?: () => boolean } } }).hatch?.privacy?.crashReports
  if (desktop) return desktop() === true
  return localSettings().get<boolean>(CRASH_REPORTS, false) === true
}

/** Where every app keeps the performance traces choice (Settings, Privacy). Off by default */
export const PERF_TRACES = 'privacy:traces'
/** Whether to ask the account server to trace this person's requests, asked before each one */
export const tracesOn = (): boolean => localSettings().get<boolean>(PERF_TRACES, false) === true

export function localSettings(prefix = 'hatch:'): Platform['settings'] {
  return {
    get<T>(key: string, fallback: T): T {
      try {
        const raw = localStorage.getItem(prefix + key)
        return raw === null ? fallback : (JSON.parse(raw) as T)
      } catch {
        return fallback
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(prefix + key, JSON.stringify(value))
      } catch {}
    },
  }
}

export function detectOS(): OS {
  if (typeof navigator === 'undefined') return 'unknown'
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Mac/.test(ua)) return 'mac'
  if (/Win/.test(ua)) return 'windows'
  if (/Linux/.test(ua)) return 'linux'
  return 'unknown'
}

/** What a plugin's local command printed */
export interface LocalRun {
  code: number | null
  stdout: string
  stderr: string
}

/** A plugin's commands and keys on this computer, as the desktop shell runs them */
export interface LocalBridge {
  /** Ask the person, in main's own dialog, to allow what the plugin lists. True when allowed */
  approve(pluginId: string): Promise<boolean>
  /** Whether it's allowed, the lines approved, and each key with where it goes and whether it's there (never the key itself) */
  status(
    pluginId: string,
  ): Promise<{ approved: boolean; lines: string[]; keys: { name: string; label: string; hosts: string[]; methods: string[]; paths: string[]; set: boolean }[]; where: 'keychain' | 'session' }>
  run(pluginId: string, command: string, args: Record<string, string>): Promise<LocalRun>
  fetch(pluginId: string, url: string, o: { secret?: string; method?: string; body?: string; headers?: Record<string, string> }): Promise<{ status: number; text: string; type: string }>
  hasSecret(pluginId: string, name: string): Promise<boolean>
  setSecret(pluginId: string, name: string, value: string): Promise<void>
  removeSecret(pluginId: string, name: string): Promise<void>
}
