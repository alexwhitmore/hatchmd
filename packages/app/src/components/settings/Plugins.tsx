import { useState } from 'react'
import { useExternal, useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { Confirm, Switch } from '../ui.tsx'
import { LocalKeys } from './PluginKeys.tsx'

// -- Plugins ------------------------------------------------------------------------------

const PERMISSION_TEXT: Record<string, string> = {
  'vault:read': 'Read your notes',
  'vault:write': 'Create and change notes',
  editor: 'Read and change the note you have open',
  ui: 'Add commands, screens, panels and settings',
  network: 'Connect to the internet (and so send out what it can read)',
  site: 'Add components and looks for your notes and sites',
  live: 'Send small live updates to others using this vault',
  agent: 'Give the AI chat new tools and instructions. What you ask the chat can reach the plugin, and its tools can change notes without asking',
  data: 'Bring data for components and charts, and act on it from their buttons',
  local: 'Run the commands its manifest lists on this computer, and use keys you give it (desktop app only, you approve each command first)',
}

export function Plugins() {
  const store = useStore()
  const plugins = useExternal(store.plugins, store.plugins.list)
  const [pending, setPending] = useState<string | null>(null)
  const builtin = plugins.filter((p) => p.manifest.builtin)
  const community = plugins.filter((p) => !p.manifest.builtin)
  const pendingPlugin = community.find((p) => p.manifest.id === pending)

  const row = (p: (typeof plugins)[number]) => (
    <div key={p.manifest.id} className="h-plugin-row">
      <span className="h-plugin-icon" aria-hidden>
        <Icon name={p.manifest.icon ?? 'puzzle'} size={16} />
      </span>
      <div className="h-plugin-text">
        <div className="h-plugin-name">
          {p.manifest.name} {!p.manifest.builtin && <span className="h-plugin-version">{p.manifest.version}</span>}
        </div>
        {p.manifest.description && <p className="h-setting-desc">{p.manifest.description}</p>}
        {!p.manifest.builtin && <p className="h-plugin-perms">{p.manifest.permissions.map((x) => PERMISSION_TEXT[x] ?? x).join(' · ') || 'No permissions'}</p>}
        {p.error && (
          <p className="h-plugin-error" role="alert">
            {p.error}
          </p>
        )}
        {p.enabled && !p.manifest.builtin && p.manifest.permissions.includes('local') && <LocalKeys pluginId={p.manifest.id} name={p.manifest.name} />}
        {p.needsReview && (
          <p className="h-plugin-review">
            <Icon name="alert" size={13} /> Its code or permissions changed since you turned it on. Turn it on again to review.
          </p>
        )}
      </div>
      <Switch
        label={`${p.manifest.name} enabled`}
        checked={p.enabled}
        onChange={(on) => {
          if (on && !p.manifest.builtin) setPending(p.manifest.id)
          else void store.plugins.setEnabled(p.manifest.id, on)
        }}
      />
    </div>
  )

  return (
    <>
      <p className="h-settings-intro">Hatch's own features are plugins too. Turn off anything you don't use.</p>
      <h4 className="h-settings-section">Core plugins</h4>
      <div className="h-plugin-list">{builtin.map(row)}</div>
      <h4 className="h-settings-section">Community plugins</h4>
      {community.length ? (
        <div className="h-plugin-list">{community.map(row)}</div>
      ) : (
        <p className="h-settings-intro">
          Put a plugin in your vault at <code>.hatch/plugins/&lt;id&gt;/</code> with a <code>manifest.json</code> and <code>main.js</code>, then reopen the vault.
        </p>
      )}
      <Confirm
        open={!!pendingPlugin}
        title={`Turn on ${pendingPlugin?.manifest.name ?? ''}?`}
        body={`It asks to: ${(pendingPlugin?.manifest.permissions ?? []).map((x) => PERMISSION_TEXT[x]?.toLowerCase() ?? x).join(', ') || 'show itself only'}. It runs walled off from the rest of Hatch and can only do what's listed. Only turn on plugins you trust. Hatch asks again if its code changes.`}
        action="Turn on"
        tone="primary"
        onResult={(ok) => {
          const id = pending
          // What it runs on this computer is allowed in the desktop's own dialog, before it starts
          const local = pendingPlugin?.manifest.permissions.includes('local') ? store.platform.local : undefined
          if (ok && id) void (local ? local.approve(id).catch(() => false) : Promise.resolve()).then(() => store.plugins.setEnabled(id, true))
          setPending(null)
        }}
      />
    </>
  )
}
