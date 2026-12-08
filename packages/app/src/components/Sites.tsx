import { httpSites, readSiteConfig, type SiteKind } from '@hatch/publish'
import { useEffect, useRef, useState } from 'react'
import { CANDIDATES } from '../candidate.ts'
import { type Store, useAppState, useStore } from '../store.ts'
import { Icon, type IconName } from './Icon.tsx'
import { Popover, Spinner } from './ui.tsx'

const KIND: Record<SiteKind, { label: string; icon: IconName }> = {
  docs: { label: 'Docs', icon: 'file' },
  blog: { label: 'Blog', icon: 'edit' },
  portfolio: { label: 'Portfolio', icon: 'image' },
  roadmap: { label: 'Roadmap', icon: 'board' },
  careers: { label: 'Careers', icon: 'user' },
}

interface SiteRow {
  id: string
  title: string
  /** Where people visit it, or null while it only exists as settings in this vault */
  url: string | null
  /** The server's admin took it down */
  down?: boolean
  kind: SiteKind | null
  /** Published from the open vault, so it can be managed here */
  here: boolean
  /** Extra places for this site: its applications board, its email updates */
  extras?: { label: string; icon: IconName; to: 'applications' | 'newsletter' }[]
}

/**
 * The server lists every site but not what kind each is: that lives in the
 * vault it's published from. Each device remembers the kinds it has seen.
 */
const KINDS_KEY = 'sites:kinds'
export function rememberSiteKind(store: Store, slug: string, kind: SiteKind) {
  const known = store.platform.settings.get<Record<string, SiteKind>>(KINDS_KEY, {})
  if (known[slug] !== kind) store.platform.settings.set(KINDS_KEY, { ...known, [slug]: kind })
}

/** Open Settings on Publish, then bring one of its sections into view once it has loaded */
function manageSite(store: Store, section?: 'applications' | 'newsletter') {
  store.openSettings('publish')
  if (!section) return
  let tries = 0
  const find = () => {
    const el = document.getElementById(`h-publish-${section}`)
    if (el) el.scrollIntoView({ block: 'start' })
    else if (++tries < 40 && store.state.settingsOpen) setTimeout(find, 100)
  }
  setTimeout(find, 50)
}

const shortUrl = (url: string) =>
  url
    .replace(/^https?:\/\//, '')
    .replace(/\?.*$/, '')
    .replace(/\/$/, '')

interface Loaded {
  rows: SiteRow[]
  error: string | null
}

async function loadSites(store: Store): Promise<Loaded> {
  const { vault, account } = store.state
  const config = vault ? await readSiteConfig(vault) : null
  const client = store.accountClient
  const rows: SiteRow[] = []
  let error: string | null = null
  let hostedHere = false
  if (account.user && client?.request && client.baseUrl) {
    const api = httpSites(client.request.bind(client), client.baseUrl)
    if (config?.hosted) rememberSiteKind(store, config.hosted, config.kind)
    const known = store.platform.settings.get<Record<string, SiteKind>>(KINDS_KEY, {})
    try {
      for (const s of await api.list()) {
        const here = !!config && config.hosted === s.slug
        hostedHere ||= here
        const kind = here ? config.kind : (known[s.slug] ?? null)
        const extras: SiteRow['extras'] = []
        if (here && kind === 'careers') extras.push({ label: 'Applications', icon: 'board', to: 'applications' })
        if (here && s.newsletter) extras.push({ label: 'Subscribers and email updates', icon: 'mail', to: 'newsletter' })
        rows.push({ id: s.id, title: s.title || s.slug, url: api.url(s), kind, here, extras, down: !!s.takenDown })
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }
  // Set up in this vault but not hosted (yet, or ever: a site can be downloaded instead)
  if (config && !hostedHere) rows.unshift({ id: 'local', title: config.title, url: null, kind: config.kind, here: true })
  // This vault's site first
  rows.sort((a, b) => Number(b.here) - Number(a.here))
  return { rows, error }
}

/** The grid button at the top left: every site you publish, and a way to start one */
export function SitesButton() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  // Publishing is turned off (Settings, Features)
  if (!useAppState((s) => s.features.publish)) return null
  return (
    <>
      <button type="button" className="h-icon-btn h-sites-btn" aria-label="Sites" aria-haspopup="dialog" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <Icon name="cards" />
      </button>
      {anchor && (
        <Popover anchor={anchor} label="Sites" onClose={() => setAnchor(null)} className="h-sites">
          <SitesPanel close={() => setAnchor(null)} />
        </Popover>
      )}
    </>
  )
}

function SitesPanel({ close }: { close(): void }) {
  const store = useStore()
  const user = useAppState((s) => s.account.user)
  const canSignIn = useAppState((s) => s.account.available)
  const vaultName = useAppState((s) => s.vaultName)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    let gone = false
    void loadSites(store).then((l) => !gone && setLoaded(l))
    return () => {
      gone = true
    }
  }, [store, user])
  // Keys work while the list loads, and focus lands on the first row once it's there
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = wrap.current
    if (!el || el.querySelector(':focus-visible, button:focus')) return
    ;(el.querySelector<HTMLElement>('button') ?? el).focus()
  }, [loaded])
  const act = (fn: () => void) => () => {
    close()
    // After the popover has given focus back to its button
    setTimeout(fn)
  }
  return (
    <div ref={wrap} tabIndex={-1} className="h-sites-wrap">
      <SitesList
        rows={loaded?.rows ?? null}
        error={loaded?.error ?? null}
        signedIn={!!user}
        canSignIn={canSignIn}
        vaultName={vaultName}
        canSwitchVault={!!store.platform.pickVault}
        onManage={(row, to) =>
          act(() => {
            if (to === 'applications' && store.state.vault?.hasFolder(CANDIDATES)) store.openBoard(CANDIDATES)
            else manageSite(store, to)
          })()
        }
        onVisit={(row) => {
          close()
          if (!row.url) return
          if (store.platform.openExternal) store.platform.openExternal(row.url)
          else window.open(row.url, '_blank', 'noopener')
        }}
        onNew={act(() => manageSite(store))}
        onSignIn={act(() => store.openSettings('account'))}
        onSwitchVault={act(() => void store.pickVault())}
      />
    </div>
  )
}

interface ListProps {
  /** Null while loading */
  rows: SiteRow[] | null
  error: string | null
  signedIn: boolean
  /** This build has a server to sign in to */
  canSignIn: boolean
  vaultName: string
  canSwitchVault: boolean
  onManage(row: SiteRow, to?: 'applications' | 'newsletter'): void
  onVisit(row: SiteRow): void
  onNew(): void
  onSignIn(): void
  onSwitchVault(): void
}

/** What the popover shows. Takes plain data, so the kit page can show every state. */
export function SitesList({ rows, error, signedIn, canSignIn, vaultName, canSwitchVault, onManage, onVisit, onNew, onSignIn, onSwitchVault }: ListProps) {
  const hasHere = !!rows?.some((r) => r.here)
  return (
    <div
      className="h-sites-panel"
      onKeyDown={(e) => {
        // Arrow keys walk the rows and buttons, as in a menu. Tab works too.
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        const els = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]
        const i = els.indexOf(document.activeElement as HTMLElement)
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length
        els[next]?.focus()
        e.preventDefault()
      }}
    >
      <h2 className="h-popover-title">Sites</h2>
      {rows === null ? (
        <p className="h-sites-note h-wait" role="status">
          <Spinner /> Loading your sites
        </p>
      ) : rows.length === 0 ? (
        <div className="h-sites-empty">
          <p>A site turns the notes you pick into a website: docs, a blog, a portfolio, a roadmap or a careers page. It can take form responses, job applications and email sign-ups.</p>
          <p>{signedIn ? 'You have no sites yet.' : canSignIn ? 'Sign in to host a site and to see the sites you already have.' : 'Build one here and download it to put on any host.'}</p>
        </div>
      ) : (
        <ul className="h-sites-list">
          {rows.map((r) => (
            <li key={r.id}>
              <div className="h-sites-item">
                <button type="button" className="h-sites-row" onClick={() => (r.here ? onManage(r) : onVisit(r))}>
                  <Icon name={r.kind ? KIND[r.kind].icon : 'link'} size={18} />
                  <span className="h-sites-text">
                    <span className="h-sites-name">{r.title}</span>
                    <span className="h-sites-sub">
                      {[r.kind ? KIND[r.kind].label : 'Site', r.down ? 'Taken down' : r.url ? shortUrl(r.url) : 'Not published yet', r.here ? null : 'From another vault'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {!r.here && <Icon name="external" size={14} className="h-sites-out" />}
                </button>
                {r.here && r.url && (
                  <button type="button" className="h-icon-btn" aria-label={`Open ${r.title} in the browser`} data-tip="Open the site" onClick={() => onVisit(r)}>
                    <Icon name="external" size={15} />
                  </button>
                )}
              </div>
              {r.extras?.map((x) => (
                <button type="button" key={x.to} className="h-sites-row h-sites-extra" onClick={() => onManage(r, x.to)}>
                  <Icon name={x.icon} size={15} />
                  <span className="h-sites-name">{x.label}</span>
                </button>
              ))}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> Couldn’t load your hosted sites. {error}
        </p>
      )}
      {rows !== null && (
        <div className="h-sites-foot">
          {hasHere ? (
            <>
              <p className="h-sites-note">
                {rows.some((r) => !r.here) ? 'A site is managed from the vault it’s published from. ' : ''}
                {vaultName || 'This vault'} already has a site. To start another, use a different vault.
              </p>
              {canSwitchVault && (
                <button type="button" className="h-btn" onClick={onSwitchVault}>
                  Open another vault
                </button>
              )}
            </>
          ) : (
            <button type="button" className="h-btn primary" onClick={onNew}>
              New site
            </button>
          )}
          {!signedIn && canSignIn && (
            <button type="button" className="h-btn" onClick={onSignIn}>
              Sign in
            </button>
          )}
        </div>
      )}
    </div>
  )
}
