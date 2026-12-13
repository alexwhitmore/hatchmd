import { useEffect, useState, type ReactNode } from 'react'
import { touchFirst } from '@hatch/ui-dom'
import { useAppState, useExternal, useStore } from '../store.ts'
import { Icon, type IconName } from './Icon.tsx'
import { useResetOn } from '../hooks.ts'
import { publishCode, useDeferred } from '../deferred.ts'
import { AiSettings } from '../ai/AiSettings.tsx'
import { Dialog, DomSlot } from './ui.tsx'
import { AccountSettings, PlanSettings } from './settings/Account.tsx'
import { Appearance, CommunityThemes } from './settings/Appearance.tsx'
import { OwnComponents } from './settings/Components.tsx'
import { EditorSettings } from './settings/Editor.tsx'
import { FeatureSettings } from './settings/Features.tsx'
import { Hotkeys } from './settings/Hotkeys.tsx'
import { Plugins } from './settings/Plugins.tsx'
import { VaultSettings } from './settings/Vaults.tsx'
import { WorkspaceSettings } from './settings/Workspace.tsx'
import { About, PrivacySettings } from './PrivacySettings.tsx'

interface Tab {
  id: string
  title: string
  icon: IconName | (string & {})
  group: string
  render: () => ReactNode
}

export function Settings() {
  const store = useStore()
  const open = useAppState((s) => s.settingsOpen)
  const tab = useAppState((s) => s.settingsTab)
  const pluginTabs = useExternal(store.plugins.settingsTabs, store.plugins.settingsTabs.all)
  const hasPlans = useAppState((s) => !!s.account.user?.billing)
  const features = useAppState((s) => s.features)
  // A link to a named page (/settings/editor) opens on that page on a phone too, not the list
  const [phonePage, setPhonePage] = useState<string | null>(() =>
    store.state.settingsOpen && store.state.settingsDeep && typeof innerWidth === 'number' && innerWidth < 760 ? store.state.settingsTab : null,
  )

  const tabs: Tab[] = [
    { id: 'appearance', title: 'Appearance', icon: 'palette', group: 'App', render: () => <Appearance /> },
    { id: 'editor', title: 'Editor', icon: 'type', group: 'App', render: () => <EditorSettings /> },
    // A phone has no keys to set. Hotkeys comes back once a real keyboard is in use
    ...(touchFirst() ? [] : [{ id: 'hotkeys', title: 'Hotkeys', icon: 'keyboard', group: 'App', render: () => <Hotkeys /> }]),
    ...(store.platform.vaults ? [{ id: 'vaults', title: 'Vaults', icon: 'folder', group: 'App', render: () => <VaultSettings /> }] : []),
    { id: 'features', title: 'Features', icon: 'checkCircle', group: 'App', render: () => <FeatureSettings /> },
    ...(features.ai ? [{ id: 'ai', title: 'AI', icon: 'chat', group: 'App', render: () => <AiSettings /> }] : []),
    { id: 'plugins', title: 'Plugins', icon: 'puzzle', group: 'Extensions', render: () => <Plugins /> },
    { id: 'themes', title: 'Community themes', icon: 'palette', group: 'Extensions', render: () => <CommunityThemes /> },
    { id: 'components', title: 'Your components', icon: 's-form', group: 'Extensions', render: () => <OwnComponents /> },
    ...pluginTabs.map((t) => ({
      id: `plugin:${t.pluginId}:${t.id}`,
      title: t.title,
      icon: 'puzzle',
      group: 'Plugin options',
      render: () => <DomSlot render={t.render} className="h-plugin-settings" deps={[t.id]} />,
    })),
    ...(features.publish ? [{ id: 'publish', title: 'Publish', icon: 'open', group: 'Share', render: () => <PublishTab /> }] : []),
    { id: 'account', title: 'Account and sync', icon: 'user', group: 'Account', render: () => <AccountSettings /> },
    // A build with no account server has no workspaces either
    ...(store.accountClient ? [{ id: 'workspace', title: 'Workspace', icon: 'board', group: 'Account', render: () => <WorkspaceSettings /> }] : []),
    ...(hasPlans ? [{ id: 'plan', title: 'Plan', icon: 'cards', group: 'Account', render: () => <PlanSettings /> }] : []),
    { id: 'privacy', title: 'Privacy', icon: 'lock', group: 'Account', render: () => <PrivacySettings /> },
    { id: 'about', title: 'About', icon: 'info', group: 'Account', render: () => <About /> },
  ]
  const current = tabs.find((t) => t.id === tab) ?? tabs[0]!
  // An address naming no page (/settings/nonsense) says the page that shows. A plugin's page, or Plan
  // (it shows once the account has loaded), may just not be here yet
  const unknown = open && !tabs.some((t) => t.id === tab) && !tab.startsWith('plugin:') && tab !== 'plan'
  useEffect(() => {
    if (unknown) store.set({ settingsTab: current.id })
  }, [unknown, current.id, store])
  const groups = [...new Set(tabs.map((t) => t.group))]
  const narrow = typeof innerWidth === 'number' && innerWidth < 760
  const deep = useAppState((s) => s.settingsDeep)
  // Opened on a named page (from the account chip, a sync warning): go straight there
  useResetOn(open && deep && narrow ? tab : null, () => {
    if (open && deep && narrow) setPhonePage(tab)
  })

  const select = (id: string) => {
    store.set({ settingsTab: id })
    setPhonePage(id)
    // The page is still sliding in: focus without scrolling to it, which would jump it halfway in at once
    if (narrow) requestAnimationFrame(() => document.querySelector<HTMLElement>('.h-settings-back')?.focus({ preventScroll: true }))
  }

  return (
    <Dialog open={open} onClose={() => (store.closeSettings(), setPhonePage(null))} title="Settings" hideTitle className="h-settings">
      <div className={`h-settings-layout ${narrow && phonePage ? 'page-open' : ''}`}>
        <nav className="h-settings-nav" aria-label="Settings sections" {...(narrow && phonePage ? { inert: true } : {})}>
          <div className="h-settings-nav-head">
            <span>Settings</span>
            <button type="button" className="h-btn ghost h-settings-done" onClick={() => store.closeSettings()}>
              Done
            </button>
          </div>
          <div role="tablist" aria-orientation="vertical" aria-label="Settings sections">
            {groups.map((g) => (
              <div key={g} className="h-settings-group">
                <div className="h-settings-group-title" role="presentation">
                  {g}
                </div>
                {tabs
                  .filter((t) => t.group === g)
                  .map((t) => (
                    <button
                      type="button"
                      key={t.id}
                      role="tab"
                      id={`set-tab-${t.id}`}
                      aria-selected={t.id === current.id}
                      aria-controls="set-panel"
                      tabIndex={t.id === current.id ? 0 : -1}
                      className="h-settings-tab"
                      onClick={() => select(t.id)}
                      onKeyDown={(e) => {
                        const i = tabs.findIndex((x) => x.id === current.id)
                        const next =
                          e.key === 'ArrowDown'
                            ? tabs[(i + 1) % tabs.length]
                            : e.key === 'ArrowUp'
                              ? tabs[(i - 1 + tabs.length) % tabs.length]
                              : e.key === 'Home'
                                ? tabs[0]
                                : e.key === 'End'
                                  ? tabs[tabs.length - 1]
                                  : null
                        if (!next) return
                        e.preventDefault()
                        store.set({ settingsTab: next.id })
                        requestAnimationFrame(() => document.getElementById(`set-tab-${next.id}`)?.focus())
                      }}
                    >
                      <Icon name={t.icon} size={15} />
                      <span>{t.title}</span>
                      <Icon name="chevron" size={12} className="h-settings-tab-chev" />
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </nav>
        <section className="h-settings-page" {...(narrow && !phonePage ? { inert: true } : {})}>
          <header className="h-settings-page-head">
            <button
              type="button"
              className="h-icon-btn h-settings-back"
              aria-label="Back to settings"
              onClick={() => {
                setPhonePage(null)
                requestAnimationFrame(() => document.getElementById(`set-tab-${current.id}`)?.focus({ preventScroll: true }))
              }}
            >
              <Icon name="back" />
            </button>
            <h3>{current.title}</h3>
            <button type="button" className="h-icon-btn h-settings-close" aria-label="Close settings" onClick={() => store.closeSettings()}>
              <Icon name="x" />
            </button>
          </header>
          {/* The tab's panel is the part that scrolls. It takes focus, so a page with
              nothing to press in it (Hotkeys) still scrolls by keyboard */}
          <div className="h-settings-body" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${current.id}`} tabIndex={0}>
            {current.render()}
          </div>
        </section>
      </div>
    </Dialog>
  )
}

/** Publishing loads after the app is on screen (see deferred.ts) */
function PublishTab() {
  const mod = useDeferred(publishCode, true)
  return mod ? <mod.PublishSettings /> : null
}
