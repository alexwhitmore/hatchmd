import { deepLinkAddress, hashAddress } from '@hatch/url-state'
import type { AgentBridge } from '@hatch/ai'
import type { SessionsBridge } from '@hatch/sessions'
import type { FileEntry, FileSystem } from '@hatch/vault'
import { detectOS, localSettings, type OpenedVault, type Platform, type SavedVault } from './index.ts'

/**
 * What the Electron preload script exposes on `window.hatch`. Every file call
 * names the vault it is for, so a note still saving from the previous vault can
 * never land in the one that was just opened.
 */
export interface DesktopBridge {
  fs: {
    list(vault: string, under?: string): Promise<FileEntry[]>
    readText(vault: string, path: string): Promise<string>
    writeText(vault: string, path: string, text: string): Promise<void>
    readBinary(vault: string, path: string): Promise<Uint8Array>
    writeBinary(vault: string, path: string, data: Uint8Array): Promise<void>
    exists(vault: string, path: string): Promise<boolean>
    mkdir(vault: string, path: string): Promise<void>
    remove(vault: string, path: string): Promise<void>
    /** Delete a folder only when it is empty. Missing in older shells */
    removeDir?(vault: string, path: string): Promise<void>
    rename(vault: string, from: string, to: string): Promise<void>
  }
  vault: {
    current(): Promise<{ name: string; path: string; fresh?: boolean }>
    pick(): Promise<{ name: string; path: string } | null>
    /** The list of vaults to switch between. Missing in older shells */
    list?(): Promise<SavedVault[]>
    open?(path: string): Promise<{ name: string; path: string }>
    rename?(path: string, name: string): Promise<void>
    forget?(path: string): Promise<void>
  }
  platform: string
  openExternal(url: string): void
  /** Open an AI assistant's app with a prompt (claude-cli://, codex://...). Main checks the link. Missing in older shells */
  openApp?(url: string): void
  /** Exports, saved through a system dialog. Missing in older shells */
  export?: {
    save(name: string, data: Uint8Array): Promise<boolean>
    pdf(name: string, html: string): Promise<boolean>
  }
  onBeforeClose?(fn: () => Promise<void>): void
  /** A `hatch://open/...` link from outside the app. Returns a function that stops listening. Missing in older shells */
  onOpenLink?(fn: (url: string) => void): () => void
  /** The app is on screen: the window shows now. Missing in older shells */
  shown?(): void
  /** Sessions: what coding agents on this computer did. Missing in older shells */
  sessions?: SessionsBridge
  privacy?: NonNullable<Platform['privacy']>
  /** Quick capture's shortcut. Missing in older shells */
  capture?: NonNullable<Platform['capture']>
  /** A file in the open vault changed outside the window. Missing in older shells */
  onFilesChanged?(fn: (path: string) => void): () => void
  /** Main is about to write a file in the vault. Missing in older shells */
  onBeforeFileChange?(fn: (path: string) => Promise<void>): void
  /** Plugins' commands and keys on this computer. Missing in older shells */
  local?: NonNullable<Platform['local']>
  /** Chat: local agents, and API keys kept by the system keychain. Missing in older shells */
  ai?: AgentBridge & {
    keys: {
      get(name: string): Promise<string | null>
      set(name: string, value: string): Promise<void>
      remove(name: string): Promise<void>
      where?(): Promise<'keychain' | 'session'>
    }
  }
}

declare global {
  interface Window {
    hatch?: DesktopBridge
  }
}

class BridgeFileSystem implements FileSystem {
  constructor(
    private b: DesktopBridge['fs'],
    private v: string,
  ) {}
  list = (under?: string) => this.b.list(this.v, under)
  readText = (p: string) => this.b.readText(this.v, p)
  writeText = (p: string, t: string) => this.b.writeText(this.v, p, t)
  readBinary = (p: string) => this.b.readBinary(this.v, p)
  writeBinary = (p: string, d: Uint8Array) => this.b.writeBinary(this.v, p, d)
  exists = (p: string) => this.b.exists(this.v, p)
  mkdir = (p: string) => this.b.mkdir(this.v, p)
  remove = (p: string) => this.b.remove(this.v, p)
  removeDir = async (p: string) => {
    // An older shell can't delete only when empty: refuse rather than take what is inside
    if (!this.b.removeDir) throw new Error('Update Hatch to delete folders')
    return this.b.removeDir(this.v, p)
  }
  rename = (a: string, b: string) => this.b.rename(this.v, a, b)
  // The main process renames on the real disk, folders included
  readonly movesFolders = true
}

export function createDesktopPlatform(bridge: DesktopBridge = window.hatch!): Platform {
  // The app is one page on hatch://app/, so its address lives in the hash. Links from outside open in it
  const address = hashAddress()
  bridge.onOpenLink?.((url) => {
    const to = deepLinkAddress(url, { schemes: ['hatch'] })
    if (to) address.open(to)
  })
  const os = bridge.platform === 'darwin' ? 'mac' : bridge.platform === 'win32' ? 'windows' : bridge.platform === 'linux' ? 'linux' : detectOS()
  return {
    kind: 'desktop',
    os,
    settings: localSettings(),
    async openInitialVault(): Promise<OpenedVault> {
      const v = await bridge.vault.current()
      return { fs: new BridgeFileSystem(bridge.fs, v.path), name: v.name, location: v.path, fresh: v.fresh === true }
    },
    async pickVault() {
      const v = await bridge.vault.pick()
      return v ? { fs: new BridgeFileSystem(bridge.fs, v.path), name: v.name, location: v.path } : null
    },
    ...(bridge.vault.list && bridge.vault.open && bridge.vault.rename && bridge.vault.forget ? { vaults: savedVaults(bridge) } : {}),
    openExternal: (url) => bridge.openExternal(url),
    ...(bridge.openApp ? { openApp: (url: string) => bridge.openApp!(url) } : {}),
    onBeforeClose: (fn) => bridge.onBeforeClose?.(fn),
    shown: () => bridge.shown?.(),
    address,
    ...(bridge.sessions ? { sessions: bridge.sessions } : {}),
    ...(bridge.privacy ? { privacy: bridge.privacy } : {}),
    ...(bridge.capture ? { capture: bridge.capture } : {}),
    ...(bridge.local ? { local: plainErrors(bridge.local) } : {}),
    ...(bridge.onBeforeFileChange ? { onBeforeFileChange: (fn: (path: string) => Promise<void>) => bridge.onBeforeFileChange!(fn) } : {}),
    ...(bridge.onFilesChanged ? { onFilesChanged: (fn: (path: string) => void) => bridge.onFilesChanged!(fn) } : {}),
    ...(bridge.ai ? { agents: bridge.ai, secrets: bridge.ai.keys } : {}),
    ...(bridge.export ? { saveFile: (name: string, data: Uint8Array) => bridge.export!.save(name, data), savePdf: (name: string, html: string) => bridge.export!.pdf(name, html) } : {}),
  }
}

/** The shell's list of vaults, opening each through the same file bridge as the first */
function savedVaults(bridge: DesktopBridge): NonNullable<Platform['vaults']> {
  const v = bridge.vault
  return plainErrors({
    list: () => v.list!(),
    open: async (path: string): Promise<OpenedVault> => {
      const o = await v.open!(path)
      return { fs: new BridgeFileSystem(bridge.fs, o.path), name: o.name, location: o.path }
    },
    rename: (path: string, name: string) => v.rename!(path, name),
    forget: (path: string) => v.forget!(path),
  })
}

/**
 * Electron puts "Error invoking remote method 'local:run': Error: " in front of what main
 * threw. Plugins show these messages in notes and Settings, so they get main's words only
 */
function plainErrors<T extends object>(api: T): T {
  const plain = (e: unknown) => new Error((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''))
  return Object.fromEntries(
    Object.entries(api).map(([k, f]) => [k, typeof f === 'function' ? (...a: unknown[]) => (f as (...a: unknown[]) => Promise<unknown>)(...a).catch((e: unknown) => Promise.reject(plain(e))) : f]),
  ) as T
}
