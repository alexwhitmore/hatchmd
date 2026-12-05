import '@hatch/app/controls.css'
import './wiki.css'
import type { OpenedVault } from '@hatch/platform'
import { createWebPlatform, openBrowserVault } from '@hatch/platform/web'
import { openWorkspace } from '@hatch/platform/workspace'
import { applyTheme, hatchDark, hatchLight } from '@hatch/theme'
import { installTooltips } from '@hatch/ui-dom'
import { starterWiki, Wiki } from '@hatch/wiki-model'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App.tsx'
import { DeviceVersionStore, VersionHistory } from '@hatch/app/ui'
import { hasWebMcp } from '@hatch/react'
import { isHiddenPath, vaultSlugs } from '@hatch/vault'
import { installLinks, setSlugs } from './ui/state.ts'
import { accountFromEnv, guardedFs, guardMoves, openedHere, openHere, wasLinked, WikiCloud, wikiKey } from './cloud.ts'

// Hatch's light and dark themes, following the system
const dark = matchMedia('(prefers-color-scheme: dark)')
const theme = () => applyTheme(dark.matches ? hatchDark : hatchLight)
theme()
dark.addEventListener('change', theme)
installTooltips()
installLinks()

// The same seam the notes app uses: a folder the person picked (remembered), else files private to this site (OPFS)
// A wiki that synced before is never seeded: see wasLinked
const starter = (key: string) => async () => (wasLinked(key) ? {} : starterWiki())
const platform = createWebPlatform({ seed: starter('wiki:browser:default'), welcome: false })
const root = createRoot(document.getElementById('root')!)
// Sign-in and sync, when the wiki is set up with a Hatch server
const account = accountFromEnv()
let stopWatching = () => {}

async function open(opened: OpenedVault, picked = false) {
  stopWatching()
  const key = wikiKey(opened)
  // An empty folder picked for the wiki starts as a new one, with the guide agents read
  // Every change the wiki makes passes the shared wiki's rules first; sync gets the files as they are
  let cloud: WikiCloud | null = null
  const shared = () => !!cloud && (cloud.snapshot().sync.remote !== null || cloud.snapshot().linkedAway)
  const guarded = { ...opened, fs: guardedFs(opened.fs, (p) => cloud?.canWrite(p) ?? true, shared) }
  const ws = await openWorkspace(guarded, { key, picked, ...(wasLinked(key) ? {} : { seed: () => starterWiki() }) })
  stopWatching = ws.stop
  guardMoves(ws.vault, (p) => cloud?.canWrite(p) ?? true, shared)
  const wiki = new Wiki(ws.vault)
  setSlugs(vaultSlugs(ws.vault))
  wiki.synced = ws.synced
  ws.onSynced((s) => {
    wiki.synced = s
  })
  // Hidden files (stars, the trash list) aren't in the index: read again when the disk is
  ws.vault.on((e) => {
    if (e.type === 'reindexed') wiki.forget()
  })
  // Older versions of each page, kept on this device as it's saved (by you, sync or an agent)
  const history = new VersionHistory(new DeviceVersionStore(), () => key)
  const record = (path: string) => {
    if (path.endsWith('.md') && !isHiddenPath(path))
      void ws.vault.read(path).then(
        (text) => history.saved(path, text),
        () => {},
      )
  }
  ws.vault.on((e) => {
    if (e.type === 'changed' || e.type === 'created') record(e.path)
    else if (e.type === 'reindexed') e.changed.forEach(record)
    else if (e.type === 'renamed') void history.renamed(e.from, e.to)
    else if (e.type === 'moved') void history.renamedMany(e.moves)
    // In a shared wiki, folder rules follow a renamed or moved page: on the page's file and the folder of pages inside it
    if (e.type === 'renamed' || e.type === 'moved')
      for (const [from, to] of e.type === 'renamed' ? [[e.from, e.to] as const] : e.moves) {
        if (!from.endsWith('.md') || !to.endsWith('.md')) continue
        // Pages inside one that moved go with its folder's rule: one move is enough
        if (e.type === 'moved' && e.moves.some(([f]) => f !== from && from.startsWith(`${f.slice(0, -3)}/`))) continue
        cloud?.moveRules(from, to)
        cloud?.moveRules(from.slice(0, -3), to.slice(0, -3))
      }
  })
  // The AI built into the browser gets the wiki's tools, where the browser has WebMCP
  const tools = new AbortController()
  const prevStop = stopWatching
  stopWatching = () => {
    tools.abort()
    prevStop()
  }
  // Signed in, the wiki syncs with the server and is shared with a team; files a pull changed are read in
  cloud = new WikiCloud(account, ws.vault, opened.fs, key, () => ws.refresh())
  // Pages in the trash for 30 days are deleted for good once what you may change is known
  void cloud.start().then(() => wiki.emptyOld().catch(() => {}))
  const beforeCloud = stopWatching
  stopWatching = () => {
    cloud.stop()
    beforeCloud()
  }
  if (hasWebMcp()) void import('./webmcp.ts').then((m) => m.giveTools(wiki, tools.signal)).catch(() => {})
  const pick = async () => {
    const next = await platform.pickVault?.()
    if (!next) return
    openHere(null)
    void open(next, true)
  }
  root.render(
    <App key={key} wiki={wiki} folder={ws.folder} onPickFolder={'showDirectoryPicker' in window ? () => void pick() : null} refresh={ws.refresh} scope={key} history={history} cloud={cloud} />,
  )
}

// A wiki opened from the server has a browser folder of its own; else the folder picked, or this browser's own
const here = openedHere()
void (here ? openBrowserVault(here, starter(`wiki:browser:${here}`)).catch(() => platform.openInitialVault()) : platform.openInitialVault()).then((v) => open(v))
