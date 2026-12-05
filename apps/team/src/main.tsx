import '@hatch/app/controls.css'
import './team.css'
import type { OpenedVault } from '@hatch/platform'
import { openWorkspace } from '@hatch/platform/workspace'
import { createWebPlatform } from '@hatch/platform/web'
import { applyTheme, hatchDark, hatchLight } from '@hatch/theme'
import { installTooltips } from '@hatch/ui-dom'
import { createRoot } from 'react-dom/client'
import { starterWorkspace, Team } from '@hatch/team-model'
import { App } from './ui/App.tsx'
import { vaultSlugs } from '@hatch/vault'
import { installLinks, setSlugs } from './ui/state.ts'
import { accountClient, rememberSamples, TeamCloud } from './cloud.ts'

// Hatch's light and dark themes, following the system
const dark = matchMedia('(prefers-color-scheme: dark)')
const theme = () => applyTheme(dark.matches ? hatchDark : hatchLight)
theme()
dark.addEventListener('change', theme)
installTooltips()
// Addresses: links move inside the app, and old #/ addresses become new ones before the first screen
installLinks()

// The same seam the notes app uses: a folder the person picked (remembered), else files private to this site (OPFS)
const platform = createWebPlatform({ seed: async () => rememberSamples(starterWorkspace()), welcome: false })
const root = createRoot(document.getElementById('root')!)
let stopWatching = () => {}

async function open(opened: OpenedVault, picked = false) {
  stopWatching()
  const key = `team:${opened.location ?? opened.name}`
  // An empty folder picked for the team starts as a new workspace, with the guide agents read
  const ws = await openWorkspace(opened, { key, picked, seed: () => rememberSamples(starterWorkspace()) })
  // Signed in to a Hatch server, the workspace syncs with one of the account's vaults
  const cloud = accountClient ? new TeamCloud(accountClient, ws.vault, key, platform.settings, ws.refresh) : null
  stopWatching = () => {
    cloud?.stop()
    ws.stop()
  }
  void cloud?.start()
  const team = new Team(ws.vault)
  setSlugs(vaultSlugs(ws.vault))
  // New tasks and pages wait for the index to catch up with the disk
  team.synced = ws.synced
  ws.onSynced((s) => {
    team.synced = s
  })
  const pick = async () => {
    const next = await platform.pickVault?.()
    if (next) void open(next, true)
  }
  root.render(
    <App
      key={opened.location ?? opened.name}
      team={team}
      folder={ws.folder}
      onPickFolder={'showDirectoryPicker' in window ? () => void pick() : null}
      refresh={ws.refresh}
      scope={key}
      cloud={cloud}
    />,
  )
}

void platform.openInitialVault().then(open)
