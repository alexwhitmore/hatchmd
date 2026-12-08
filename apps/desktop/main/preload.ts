import { contextBridge, ipcRenderer } from 'electron'

// The crash report choice, kept by main. Asked once here so the window knows it before anything can break
let crashReports = ipcRenderer.sendSync('privacy:start') === true

const call =
  (name: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(name, ...args)

// The only surface the renderer gets. Every path is checked again in main.
contextBridge.exposeInMainWorld('hatch', {
  fs: {
    list: call('fs:list'),
    readText: call('fs:readText'),
    writeText: call('fs:writeText'),
    readBinary: call('fs:readBinary'),
    writeBinary: call('fs:writeBinary'),
    exists: call('fs:exists'),
    mkdir: call('fs:mkdir'),
    remove: call('fs:remove'),
    removeDir: call('fs:removeDir'),
    rename: call('fs:rename'),
  },
  vault: {
    current: call('vault:current'),
    pick: call('vault:pick'),
    list: call('vault:list'),
    open: call('vault:open'),
    rename: call('vault:rename'),
    forget: call('vault:forget'),
  },
  export: {
    save: call('export:save'),
    pdf: call('export:pdf'),
  },
  // Chat: agents run in the main process, and keys are kept by the system keychain
  ai: {
    agents: call('ai:agents'),
    start: call('ai:start'),
    prompt: call('ai:prompt'),
    cancel: call('ai:cancel'),
    permission: call('ai:permission'),
    fsReply: call('ai:fsReply'),
    close: call('ai:close'),
    onEvent: (fn: (session: string, event: unknown) => void) => {
      const on = (_e: unknown, session: string, event: unknown) => fn(session, event)
      ipcRenderer.on('ai:event', on)
      return () => ipcRenderer.removeListener('ai:event', on)
    },
    keys: {
      get: call('ai:key:get'),
      set: call('ai:key:set'),
      remove: call('ai:key:remove'),
      where: call('ai:key:where'),
    },
  },
  // Plugins' commands and keys on this computer (ctx.local). Main reads the plugin's manifest and checks every call
  local: {
    approve: call('local:approve'),
    status: call('local:status'),
    run: call('local:run'),
    fetch: call('local:fetch'),
    hasSecret: call('local:secret:has'),
    setSecret: call('local:secret:set'),
    removeSecret: call('local:secret:remove'),
  },
  // What the app sends on its own: crash reports and update checks
  privacy: {
    get: call('privacy:get'),
    set: async (patch: unknown) => {
      await ipcRenderer.invoke('privacy:set', patch)
      const p = (patch ?? {}) as Record<string, unknown>
      if (typeof p.crashReports === 'boolean') crashReports = p.crashReports
    },
    crashReports: () => crashReports,
  },
  // Sessions: what coding agents on this computer did. Reading happens in main
  sessions: {
    status: call('sessions:status'),
    list: call('sessions:list'),
    get: call('sessions:get'),
    board: call('sessions:board'),
    corrections: call('sessions:corrections'),
    setCorrectionsEvery: call('sessions:corrections:every'),
    trackRule: call('sessions:rules:track'),
    untrackRule: call('sessions:rules:untrack'),
    setCheck: call('sessions:check'),
    guards: call('sessions:guards'),
    addGuard: call('sessions:guards:add'),
    removeGuard: call('sessions:guards:remove'),
    guardEverywhere: call('sessions:guards:everywhere'),
    setReadGuard: call('sessions:guards:read'),
    setOutbound: call('sessions:guards:outbound'),
    gate: call('sessions:gate'),
    recall: call('sessions:recall'),
    replays: call('sessions:replays'),
    replay: call('sessions:replay'),
    mcp: call('sessions:mcp'),
    doctor: call('sessions:doctor'),
    skills: call('sessions:skills'),
    applySkills: call('sessions:skills:apply'),
    setMcp: call('sessions:mcp:set'),
    setRecall: call('sessions:recall:set'),
    notes: call('sessions:notes'),
    syncNotes: call('sessions:notes:sync'),
    keepNote: call('sessions:notes:keep'),
    dropNote: call('sessions:notes:drop'),
    ruleFiles: call('sessions:notes:rulefiles'),
    workNotes: call('sessions:work'),
    pickWorkFolder: call('sessions:work:folder'),
    pickWorkVault: call('sessions:work:vault'),
    workNotesOff: call('sessions:work:off'),
    setGate: call('sessions:gate:set'),
    addAccount: call('sessions:accounts:add'),
    removeAccount: call('sessions:accounts:remove'),
    setFolder: call('sessions:folder'),
    setKeep: call('sessions:keep'),
    forget: call('sessions:forget'),
    clear: call('sessions:clear'),
    previewHooks: call('sessions:hooks:preview'),
    setHooks: call('sessions:hooks:set'),
    previewRules: call('sessions:rules:preview'),
    applyRules: call('sessions:rules:apply'),
    onChange: (fn: () => void) => {
      const on = () => fn()
      ipcRenderer.on('sessions:changed', on)
      void ipcRenderer.invoke('sessions:watch')
      return () => ipcRenderer.removeListener('sessions:changed', on)
    },
  },
  // Quick capture from any app: its shortcut, kept by main
  capture: {
    get: call('capture:get'),
    set: call('capture:set'),
    open: () => void ipcRenderer.invoke('capture:open'),
  },
  // A file in the open vault changed outside the window (a quick capture). The window reads the folder again
  onFilesChanged: (fn: (path: string) => void) => {
    const on = (_e: unknown, path: unknown) => {
      if (typeof path === 'string') fn(path)
    }
    ipcRenderer.on('vault:changed', on)
    return () => ipcRenderer.removeListener('vault:changed', on)
  },
  // Main is about to write a file in the vault (a quick capture): save what's being typed in it first
  onBeforeFileChange: (fn: (path: string) => Promise<void>) => {
    ipcRenderer.on('vault:will-change', (_e, path: unknown, id: unknown) => {
      if (typeof path !== 'string') return
      void fn(path)
        .catch(() => {})
        .finally(() => ipcRenderer.send('vault:ready', id))
    })
  },
  platform: process.platform,
  // A hatch://open/... link from outside the app. The page reads it as an address, nothing more
  onOpenLink: (fn: (url: string) => void) => {
    const on = (_e: unknown, url: unknown) => {
      if (typeof url === 'string') fn(url)
    }
    ipcRenderer.on('hatch:open-link', on)
    return () => ipcRenderer.removeListener('hatch:open-link', on)
  },
  openExternal: (url: string) => ipcRenderer.send('open-external', url),
  // An AI assistant's app, with a prompt in its message box. Main opens only the links it knows
  openApp: (url: string) => ipcRenderer.send('open-app', url),
  shown: () => ipcRenderer.send('hatch:shown'),
  // The window waits for this before closing, so the last edits reach disk
  onBeforeClose: (fn: () => Promise<void>) => {
    ipcRenderer.on('hatch:before-close', () => {
      // Close either way, but say why the last save failed
      void fn()
        .catch((error: unknown) => console.error('[hatch] saving before close failed:', error))
        .finally(() => ipcRenderer.send('hatch:close-ready'))
    })
  },
})

// Full screen hides the Mac's window buttons, so the top bar takes their room back (37-desktop.css)
ipcRenderer.on('hatch:fullscreen', (_e, on: unknown) => document.documentElement.toggleAttribute('data-fullscreen', on === true))
