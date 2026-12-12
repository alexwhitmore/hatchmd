import { renderMermaidSvg } from '@hatch/editor'
import { pluginSite } from '../pluginSite.ts'
import { browserCardRaster, browserImageSizer } from '../images.ts'
import { writeZip } from '@hatch/import'
import { buildSite, DEFAULT_SITE, httpNewsletter, RemoteError, httpSites, type NewsletterInfo, type Page, pageAsEmail, readSiteConfig, readSiteTemplates, pluginLooks, type OwnTemplate, type RemoteSite, type SiteFeatures, type SiteConfig, type SiteKind, type Visibility, writeSiteConfig } from '@hatch/publish'
import { builtinThemes } from '@hatch/theme'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CANDIDATES, pullApplications } from '../careers.ts'
import { RETENTION_MONTHS } from '../retention.ts'
import { followNewsletter, useSiteChanges } from './siteChanges.ts'
import { useAppState, useStore } from '../store.ts'
import { saveFile } from '../saveFile.ts'
import { Icon } from './Icon.tsx'
import { Button, Confirm, Segmented, SwitchRow } from './ui.tsx'
import { rememberSiteKind } from './Sites.tsx'
import { DocsSettings } from './DocsSettings.tsx'
import { LanguagesField } from './LanguagesField.tsx'
import { SiteLook } from './SiteLook.tsx'
import { SiteDomainSettings } from './SiteDomain.tsx'
import { SiteContentApi } from './SiteContentApi.tsx'
import { SiteWebhookSettings } from './SiteWebhook.tsx'
import { SiteNotifySettings } from './SiteNotify.tsx'
import { SiteStatsSettings } from './SiteStats.tsx'
import { SitePreview } from './SitePreview.tsx'
import { SlugPicker, StartSite } from './PublishStart.tsx'
import { startSite } from '../siteKits.ts'
import { Select } from './Select.tsx'

const KINDS: { value: SiteKind; label: string; help: string }[] = [
  { value: 'docs', label: 'Docs', help: 'Product docs: folders become sidebar groups or header tabs, with search and On this page. For guides, references and knowledge bases.' },
  { value: 'blog', label: 'Blog', help: 'Dated posts, newest first, with tags and an RSS feed. Give posts a date property.' },
  { value: 'portfolio', label: 'Portfolio', help: 'An intro, your work as cards (notes in a Projects folder) and your writing.' },
  { value: 'roadmap', label: 'Roadmap', help: 'A public board of what you’re working on, from notes with a status property. Visitors upvote, and dated notes make the changelog.' },
  { value: 'careers', label: 'Careers', help: 'Open roles by team, each with an application form. Put job posts in a Jobs folder, with team and location properties.' },
]

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)

/**
 * Turn a vault into a website. The site is built here, on this device: only
 * the notes you choose (and the files they use) go into it, and a download
 * works without any account. Signed in, it can be hosted and shared.
 */
export function PublishSettings() {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const vaultName = useAppState((s) => s.vaultName)
  const user = useAppState((s) => s.account.user)
  const tree = useAppState((s) => s.tree)
  const [config, setConfig] = useState<SiteConfig | null>(null)
  // No site settings in this vault yet: offer a kit first
  const [fresh, setFresh] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadedRemote, setRemote] = useState<RemoteSite | null>(null)
  const [features, setFeatures] = useState<SiteFeatures>({ private: true, invites: true, newsletter: false, careers: false, domains: false, analytics: false, notify: false })
  const [invites, setInvites] = useState('')
  // Templates saved in this vault (.hatch/site-templates), then looks from plugins as they come and go
  const [own, setOwn] = useState<{ templates: OwnTemplate[]; ids: string[] }>({ templates: [], ids: [] })
  const looksVersion = useSyncExternalStore(store.plugins.looks.subscribe, () => store.plugins.looks.version)
  const saved = useMemo(() => [...own.templates, ...pluginLooks(pluginSite(store.plugins).looks, own.ids)], [own, looksVersion, store])
  const [confirmRemove, setConfirmRemove] = useState(false)
  // The built site shown in Preview, until it closes
  const [preview, setPreview] = useState<ReadonlyMap<string, Uint8Array> | null>(null)
  const ids = { title: useId(), desc: useId(), author: useId(), home: useId(), light: useId(), dark: useId(), slug: useId(), invites: useId(), url: useId() }

  const client = store.accountClient
  const sites = useMemo(() => (client?.request && user && client.baseUrl ? httpSites(client.request.bind(client), client.baseUrl) : null), [client, user])

  useEffect(() => {
    if (!vault) return
    const load = async () => {
      const [c, t] = await Promise.all([readSiteConfig(vault), readSiteTemplates(vault)])
      setOwn(t)
      setFresh(!c)
      setConfig(c ?? { ...DEFAULT_SITE, title: vaultName, folders: [] })
    }
    void load()
  }, [vault, vaultName])
  const served = config?.hosted ? loadedRemote : null
  // Find this vault's hosted site, if it has one
  const hosted = config?.hosted
  // A slider sends many changes a second: the panel follows each one, site.json gets the last
  const unsaved = useRef<{ next: SiteConfig; timer: ReturnType<typeof setTimeout> } | null>(null)
  const flush = useCallback(async () => {
    const u = unsaved.current
    unsaved.current = null
    if (!u || !vault) return
    clearTimeout(u.timer)
    await writeSiteConfig(vault, u.next)
  }, [vault])
  useEffect(() => {
    // Closing the window inside the wait still saves
    const save = () => void flush()
    addEventListener('pagehide', save)
    return () => {
      removeEventListener('pagehide', save)
      save()
    }
  }, [flush])
  // Settings changed here show at once, on top of what the server last said, and send when they can
  /**
   * What the server says about a site becomes what's shown, and the site's own
   * newsletter setting (which puts the sign-up form on its pages) follows it,
   * so a switch the server refused never leaves the pages asking for subscribers
   */
  const serve = useCallback(
    (s: RemoteSite | null) => {
      setRemote(s)
      if (!vault || !s) return
      const follow = async () => {
        // A held change goes to disk first, so the newsletter switch builds on it
        await flush()
        const next = await followNewsletter(vault, s)
        if (next) setConfig(next)
      }
      void follow()
    },
    [vault, flush],
  )
  const { key: siteKey, shown: remote, answers } = useSiteChanges(store, served, hosted, serve)
  const refresh = useCallback(() => {
    if (!sites || !hosted) return
    const asked = answers.current
    const load = async () => {
      try {
        const { sites: all, features: f } = await sites.overview()
        setFeatures(f)
        const s = all.find((x) => x.slug === hosted) ?? null
        // A change was answered while this list was on its way: that answer is newer
        if (answers.current !== asked) return
        serve(s)
        if (s) setInvites(s.invites.join('\n'))
      } catch {
        setRemote(null)
      }
    }
    void load()
  }, [sites, hosted, serve])
  useEffect(refresh, [refresh])

  if (!vault || !config) return null
  const folders = tree.filter((n) => n.kind === 'folder').map((n) => n.path)
  const notes = vault.allNotes().filter((n) => !n.path.startsWith('.'))
  const allThemes = [...builtinThemes, ...store.allThemes().filter((t) => !builtinThemes.includes(t))]

  const update = (patch: Partial<SiteConfig>) => {
    const next = { ...config, ...patch }
    setConfig(next)
    if (unsaved.current) clearTimeout(unsaved.current.timer)
    unsaved.current = { next, timer: setTimeout(() => void flush(), 250) }
  }
  const toggleFolder = (f: string, on: boolean) => update({ folders: on ? [...(config.folders ?? []), f] : (config.folders ?? []).filter((x) => x !== f) })

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label)
    setError(null)
    setStatus(null)
    try {
      await store.flushActive()
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  // Link-preview cards only where files ship (download, preview, publish): listing forms or posts doesn't draw them
  const build = async (cfg: SiteConfig = config, cards = false) => {
    const site = await buildSite(vault, cfg, { firstPaint: true, themes: store.allThemes(), mermaid: renderMermaidSvg, images: browserImageSizer, ...pluginSite(store.plugins), ...(cards ? { cards: browserCardRaster } : {}) })
    if (!site.pages.length) throw new Error(site.warnings[0] ?? 'Nothing to publish yet.')
    return site
  }

  const download = () =>
    run('Building', async () => {
      const site = await build(config, true)
      const zip = writeZip(Object.fromEntries(site.files))
      // A save dialog where the app has one (a link with `download` does nothing in a web view), a download in a browser
      if (!(await saveFile(store, `${slugify(config.title) || 'site'}.zip`, zip, 'application/zip'))) return
      setStatus(`Built ${site.pages.length} ${site.pages.length === 1 ? 'page' : 'pages'}. Upload the files in the .zip to any static host.${site.warnings.length ? ` ${site.warnings.join(' ')}` : ''}`)
    })

  /** Build the site as it would publish (same address and forms) and show it here first */
  const showPreview = () =>
    run('Previewing', async () => {
      const address = remote?.visibility === 'public' && remote.url ? remote.url : config.url
      const site = await build({ ...config, hosted: remote?.slug ?? config.hosted, url: address }, true)
      setPreview(site.files)
    })

  const publish = (slug: string) =>
    run('Publishing', async () => {
      if (!sites) return
      // Build knowing where it's hosted, so forms (apply, subscribe) are included the first time too
      // A public hosted site knows its address, so its pages get canonical links, a sitemap and full RSS links.
      // A newly made one learns it on its next publish.
      const address = remote?.visibility === 'public' && remote.url ? remote.url : config.url
      const site = await build({ ...config, hosted: remote?.slug ?? slug, url: address }, true)
      let target = remote
      if (!target) {
        target = await sites.create(slug, config.title)
        update({ hosted: target.slug })
      }
      target = await sites.deploy(target.id, writeZip(Object.fromEntries(site.files)))
      // So the Sites list can say what kind it is from any vault on this device
      rememberSiteKind(store, target.slug, config.kind)
      setRemote(target)
      setStatus(`Published ${site.pages.length} ${site.pages.length === 1 ? 'page' : 'pages'}.`)
    })

  /** A change to the site's settings: on screen at once, on the server when it can be. A refusal puts it back and says why. */
  const change = (patch: { visibility?: Visibility; invites?: string[]; newsletter?: boolean }): Promise<boolean> => {
    if (!remote) return Promise.resolve(false)
    setError(null)
    return store.actions.run('updateSite', { params: { id: remote.id }, body: patch }, siteKey).then(
      () => true,
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e))
        return false
      },
    )
  }
  // A new link key is made by the server, so it waits for its answer
  const newKey = () =>
    run('Saving', async () => {
      if (!sites || !remote) return
      setRemote(await sites.update(remote.id, { newKey: true }))
      setStatus('Made a new link. The old one no longer works.')
    })

  const kind = KINDS.find((k) => k.value === config.kind)!
  const url = remote && sites ? sites.url(remote) : null
  const selected = new Set(config.folders ?? [])

  return (
    <div className="h-publish">
      <p className="h-settings-intro">Turn this vault into a website. Only the notes you pick go into it, along with the images they use. Links to anything else show as plain text.</p>
      {fresh && !remote && (
        <StartSite
          busy={busy === 'Starting'}
          onPick={(kit) =>
            void run('Starting', async () => {
              await flush()
              const next = await startSite(vault, kit, { title: config.title || vaultName, examples: true })
              setConfig(next)
              setFresh(false)
              setStatus(`Added example notes in ${next.folders![0]}. Change them, then publish.`)
            })
          }
        />
      )}

      <section className="h-publish-section" aria-labelledby={`${ids.title}-h`}>
        <h3 id={`${ids.title}-h`}>Site</h3>
        <div className="h-field">
          <label htmlFor={ids.title}>Title</label>
          <input id={ids.title} className="h-input" value={config.title} onChange={(e) => update({ title: e.target.value })} />
        </div>
        <div className="h-publish-row">
          <span className="h-studio-label">Kind</span>
          <Segmented label="Kind of site" value={config.kind} options={KINDS.map(({ value, label }) => ({ value, label }))} onChange={(v) => update({ kind: v })} />
        </div>
        <p className="h-help">{kind.help}</p>
        <div className="h-field">
          <label htmlFor={ids.desc}>Description</label>
          <input id={ids.desc} className="h-input" value={config.description ?? ''} placeholder="One line about the site" onChange={(e) => update({ description: e.target.value })} />
        </div>
        <div className="h-field">
          <label htmlFor={ids.author}>Author</label>
          <input id={ids.author} className="h-input" value={config.author ?? ''} placeholder={user?.name ?? ''} onChange={(e) => update({ author: e.target.value })} />
        </div>
        <LanguagesField config={config} notes={notes.map((n) => n.path)} update={update} />
      </section>

      <section className="h-publish-section" aria-labelledby={`${ids.home}-h`}>
        <h3 id={`${ids.home}-h`}>What to publish</h3>
        <fieldset className="h-publish-folders">
          <legend className="sr-only">Folders</legend>
          {folders.map((f) => (
            <label key={f} className="h-checkrow">
              <input type="checkbox" className="h-checkbox" checked={selected.has(f)} onChange={(e) => toggleFolder(f, e.target.checked)} />
              <Icon name="folder" size={15} /> {f}
            </label>
          ))}
          {!folders.length && <p className="h-help">This vault has no folders yet.</p>}
        </fieldset>
        <p className="h-help">
          Any note with <code>publish: true</code> in its properties is included too, and <code>publish: false</code> keeps one out.
        </p>
        <div className="h-field">
          <label htmlFor={ids.home}>Home page</label>
          <Select id={ids.home} value={config.home ?? ''} options={[{ value: '', label: 'Automatic (an index, home or README note)' }, ...notes.map((n) => ({ value: n.path, label: n.path.replace(/\.md$/, '') }))]} onChange={(v) => update({ home: v || undefined })} />
        </div>
        <div className="h-publish-two">
          <div className="h-field">
            <label htmlFor={ids.light}>Light theme</label>
            <Select id={ids.light} value={config.theme?.light ?? 'hatch-light'} options={allThemes.filter((t) => t.appearance === 'light').map((t) => ({ value: t.id, label: t.name }))} onChange={(light) => update({ theme: { ...config.theme, light } })} />
          </div>
          <div className="h-field">
            <label htmlFor={ids.dark}>Dark theme</label>
            <Select id={ids.dark} value={config.theme?.dark ?? 'hatch-dark'} options={allThemes.filter((t) => t.appearance === 'dark').map((t) => ({ value: t.id, label: t.name }))} onChange={(dark) => update({ theme: { ...config.theme, dark } })} />
          </div>
        </div>
      </section>

      <section className="h-publish-section" aria-labelledby={`${ids.slug}-h`}>
        <h3 id={`${ids.slug}-h`}>Publish</h3>
        {!sites ? (
          <p className="h-help">{client ? 'Sign in to host the site on your Hatch server and share it.' : 'Download the site and put it on any static host, like GitHub Pages or Netlify.'}</p>
        ) : remote ? (
          <>
            <div className="h-publish-url">
              <Icon name="link" size={14} />
              <a href={url!} target="_blank" rel="noopener" id={ids.url}>
                {url!.replace(/\?key=.*$/, '')}
              </a>
              <button type="button" className="h-btn ghost" onClick={() => void navigator.clipboard?.writeText(url!).then(() => setStatus('Link copied.'))}>
                Copy link
              </button>
            </div>
            <p className="h-help">{remote.updatedAt ? `Last published ${new Date(remote.updatedAt).toLocaleString()}.` : 'Not published yet.'}</p>
            {remote.takenDown && (
              <div className="h-notice warning" role="status">
                <p>
                  <Icon name="alert" size={16} />
                  <span>
                    <strong>This site was taken down on {new Date(remote.takenDown.at).toLocaleDateString()}.</strong> {remote.takenDown.reason} Nobody can see it, and it can’t be published until it’s back. If you think this is a mistake, reply to the email we sent you.
                  </span>
                </p>
              </div>
            )}
            <fieldset className="h-publish-vis">
              <legend>Who can see it</legend>
              {(
                [
                  ['public', 'Anyone', 'Anyone can find and read it.', ''],
                  ['link', 'Anyone with the link', 'The link has a secret in it. Make a new one to cut off old links.', features.private ? '' : 'This server needs its own domain for sites before they can be private.'],
                  ['invite', 'Only people you invite', 'We email them a link to sign in. No account needed.', !features.private ? 'This server needs its own domain for sites before they can be private.' : features.invites ? '' : 'This server needs email set up before you can invite people.'],
                ] as const
              ).map(([v, label, help, why]) => {
                const off = !!why && remote.visibility !== v
                return (
                  <label key={v} className={`h-radio${off ? ' is-disabled' : ''}`}>
                    <input type="radio" className="h-radio-input" name="vis" checked={remote.visibility === v} disabled={off} onChange={() => void change({ visibility: v })} />
                    <span>
                      <strong>{label}</strong>
                      <small>{why || help}</small>
                    </span>
                  </label>
                )
              })}
            </fieldset>
            {remote.visibility === 'link' && (
              <button type="button" className="h-btn" onClick={() => void newKey()}>
                Make a new link
              </button>
            )}
            {remote.visibility === 'invite' && (
              <div className="h-field">
                <label htmlFor={ids.invites}>Invited emails, one per line</label>
                <textarea id={ids.invites} className="h-input h-textarea" rows={4} value={invites} onChange={(e) => setInvites(e.target.value)} onBlur={() => {
                    const list = invites.split(/[\s,]+/).filter(Boolean)
                    // Leaving the box without changing it sends nothing
                    if (list.join('\n') !== remote.invites.join('\n')) void change({ invites: list })
                  }} />
              </div>
            )}
          </>
        ) : (
          <SlugPicker initial={slugify(config.title || vaultName)} id={ids.slug} onPublish={(slug) => void publish(slug)} busy={!!busy} publishing={busy === 'Publishing'} />
        )}
        <div className="h-row-actions">
          <Button icon="eye" aria-disabled={!!busy} loading={busy === 'Previewing'} onClick={() => {
            if (!busy) void showPreview()
          }}>
            Preview
          </Button>
          {sites && remote && (
            <Button variant="primary" aria-disabled={!!busy || !!remote.takenDown} loading={busy === 'Publishing'} onClick={() => {
              if (!busy && !remote.takenDown) void publish(remote.slug)
            }}>
              Publish changes
            </Button>
          )}
          <Button aria-disabled={!!busy} loading={busy === 'Building'} onClick={() => {
            if (!busy) void download()
          }}>
            Download as .zip
          </Button>
          {sites && remote && (
            <Button className="danger-text" loading={busy === 'Removing'} onClick={() => setConfirmRemove(true)}>
              Unpublish
            </Button>
          )}
        </div>
        <p className="sr-only" role="status">
          {busy ?? ''}
        </p>
        {status && (
          <p className="h-publish-status" role="status">
            <Icon name="checkCircle" size={14} /> {status}
          </p>
        )}
        {error && (
          <p className="h-form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
      </section>
      {sites && remote && features.analytics && !remote.takenDown && <SiteStatsSettings sites={sites} site={remote} />}
      {sites && remote && features.domains && !remote.takenDown && <SiteDomainSettings sites={sites} site={remote} onChange={refresh} />}
      {sites && remote && remote.webhook !== undefined && !remote.takenDown && <SiteWebhookSettings sites={sites} site={remote} />}
      {sites && remote?.visibility === 'public' && !remote.takenDown && <FormEmbeds url={sites.url(remote)} build={async () => (await build()).files} />}
      {sites && remote && features.notify && !remote.takenDown && <SiteNotifySettings sites={sites} site={remote} />}
      {sites && remote && config.kind === 'careers' && <CareersSettings retention={config.retention ?? 0} onRetention={(retention) => update({ retention })} />}
      {config.kind !== 'careers' && <SiteContentApi enabled={!!config.api} onChange={(api) => update({ api })} url={sites && remote?.visibility === 'public' && !remote.takenDown ? sites.url(remote) : null} />}
      {(config.kind === 'blog' || config.kind === 'portfolio') && <SiteLook config={config} update={update} vault={vault} themes={allThemes} saved={saved} onSaved={setOwn} />}
      {config.kind === 'docs' && <DocsSettings config={config} files={vault.entries().flatMap((e) => (e.kind === 'file' ? [e.path] : []))} update={update} />}
      {config.kind === 'roadmap' && (
        <section className="h-publish-section" aria-label="Roadmap">
          <h3>Roadmap</h3>
          <SwitchRow
            checked={!!config.ideas}
            onChange={(ideas) => update({ ideas })}
            label="Let visitors suggest ideas"
            description="Adds a form under the board. Ideas come into the Ideas folder as private notes. To put one on the board, give it a status and change its publish property to true."
          />
          {sites && (
            <SwitchRow
              checked={!!config.updates}
              onChange={(updates) => update({ updates })}
              label="Let visitors follow ideas"
              description="Adds a follow form to each idea’s page. When you publish a new status, the people who confirmed their address get one email about it."
            />
          )}
          <p className="h-help">Columns follow the status property: Under review, Planned, In progress and Done, then any others you use. Vote counts are copied into each note’s votes property. To merge a duplicate idea, give it a merged property that links to the other one, and its votes count there.</p>
          {sites && remote?.visibility === 'public' && <RoadmapEmbed url={sites.url(remote)} />}
        </section>
      )}
      {sites && remote && client?.request && (
        <NewsletterSettings
          site={remote}
          siteUrl={sites.url({ ...remote, visibility: 'public' })}
          enabled={remote.newsletter ?? !!config.newsletter}
          available={features.newsletter}
          email={user?.email ?? ''}
          onToggle={(on) => void change({ newsletter: on })}
          request={client.request.bind(client)}
          build={async () => (await build()).pages}
        />
      )}
      {preview && (
        <SitePreview
          files={preview}
          onClose={() => setPreview(null)}
          publish={sites && remote && !remote.takenDown ? { label: 'Publish changes', run: () => {
            setPreview(null)
            void publish(remote.slug)
          } } : undefined}
        />
      )}
      <Confirm
        open={confirmRemove}
        title="Unpublish this site?"
        body="It comes down right away. The address stays yours for 30 days in case you change your mind. Your notes are not touched."
        action="Unpublish"
        onResult={(ok) => {
          setConfirmRemove(false)
          if (ok && sites && remote)
            void run('Removing', async () => {
              await sites.remove(remote.id)
              setRemote(null)
              update({ hosted: undefined })
              setStatus('The site is down.')
            })
        }}
      />
    </div>
  )
}

function FormEmbeds({ url, build }: { url: string; build(): Promise<Map<string, Uint8Array>> }) {
  const [forms, setForms] = useState<{ title: string; path: string }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const find = async () => {
    setBusy(true)
    try {
      const files = await build()
      const dec = new TextDecoder()
      setForms(
        [...files]
          .filter(([path]) => /^embed\/form-[a-z0-9-]+\.html$/.test(path))
          .map(([path, data]) => ({ path, title: /<title>([^<]*)<\/title>/.exec(dec.decode(data))?.[1]?.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'") ?? path })),
      )
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const copy = (f: { title: string; path: string }) => {
    const code = `<iframe src="${new URL(f.path, url).href}" title="${f.title.replace(/"/g, '&quot;')}" width="100%" height="560" style="border:0"></iframe>`
    void navigator.clipboard?.writeText(code).then(() => setNote(`Embed code for “${f.title}” copied.`))
  }
  return (
    <section className="h-publish-section" aria-label="Forms on other sites">
      <h3>Forms on other sites</h3>
      <p className="h-help">Put a form from this site on any other page, like a landing page or a help center. Responses come into the vault like the others. Publish the site first, so the code has a form to show.</p>
      {forms === null ? (
        <Button loading={busy} onClick={() => !busy && void find()}>
          Show embed codes
        </Button>
      ) : forms.length ? (
        <ul className="h-publish-forms">
          {forms.map((f) => (
            <li key={f.path}>
              <span>{f.title}</span>
              <Button icon="link" onClick={() => copy(f)} aria-label={`Copy embed code for ${f.title}`}>
                Copy embed code
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="h-help">No forms on this site yet. Add a form block to a published note, then publish.</p>
      )}
      <p className="h-help" role="status">
        {note}
      </p>
    </section>
  )
}

/** The code to show a public roadmap's top ideas on another site */
function RoadmapEmbed({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  const code = `<iframe src="${new URL('embed.html', url).href}" title="Roadmap" width="100%" height="480" style="border:0"></iframe>`
  return (
    <div className="h-publish-embed">
      <p className="h-help">Show the most-voted ideas on another site, like your app’s changelog or help center. Each one links to its page here.</p>
      <Button icon="link" onClick={() => void navigator.clipboard?.writeText(code).then(() => setCopied(true))}>
        Copy embed code
      </Button>
      <p className="h-help" role="status">
        {copied ? 'Embed code copied.' : ''}
      </p>
    </div>
  )
}

function NewsletterSettings({ site, siteUrl, enabled, available, email, onToggle, request, build }: { site: RemoteSite; siteUrl: string; enabled: boolean; available: boolean; email: string; onToggle(on: boolean): void; request: (path: string, init?: RequestInit) => Promise<Response>; build(): Promise<Page[]> }) {
  const api = useMemo(() => httpNewsletter(request), [request])
  const [info, setInfo] = useState<NewsletterInfo | null>(null)
  const [pages, setPages] = useState<Page[] | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string; unverified?: boolean } | null>(null)
  const [confirm, setConfirm] = useState(false)
  const ids = { h: useId(), post: useId() }
  const isPublic = site.visibility === 'public'

  const load = () =>
    void api
      .info(site.id)
      .then(setInfo)
      .catch(() => setInfo(null))
  useEffect(() => {
    if (available) load()
    // Runs on these dependencies only, on purpose
  }, [site.id, available])
  // Keep progress fresh while an issue is going out
  useEffect(() => {
    if (!info?.issues.some((i) => !i.done)) return
    const t = setTimeout(load, 2000)
    return () => clearTimeout(t)
    // Runs on these dependencies only, on purpose
  }, [info])

  const choose = async () => {
    setBusy('posts')
    try {
      const ps = (await build()).slice().sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
      setPages(ps)
      setPick(ps[0]?.path ?? '')
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }
  const page = pages?.find((p) => p.path === pick)
  const sentBefore = page ? info?.issues.find((i) => i.path === page.path) : undefined
  const active = info?.counts.active ?? 0

  const act = async (label: string, fn: () => Promise<string>) => {
    setBusy(label)
    setMsg(null)
    try {
      setMsg({ ok: true, text: await fn() })
      load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message, unverified: e instanceof RemoteError && e.code === 'unverified' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="h-publish-section" id="h-publish-newsletter" aria-labelledby={ids.h}>
      <h3 id={ids.h}>Email updates</h3>
      {!available ? (
        <p className="h-help">This server needs email set up (HATCH_MAIL) before readers can subscribe.</p>
      ) : (
        <>
          <SwitchRow
            checked={enabled}
            onChange={onToggle}
            label="Show a subscribe form on the site"
            description={
              <>
                {enabled ? 'Publish changes to add the form. ' : ''}Readers confirm by email before they get anything, and every email has a one-click unsubscribe link.
                {!isPublic && ' Email updates only work while the site is public.'}
              </>
            }
          />
          {info && (
            <p className="h-newsletter-count">
              <strong>{active}</strong> {active === 1 ? 'subscriber' : 'subscribers'}
              {info.counts.pending > 0 && <span> · {info.counts.pending} waiting to confirm</span>}
            </p>
          )}
          {!pages ? (
            <Button loading={busy === 'posts'} aria-disabled={!!busy} onClick={() => !busy && void choose()}>
              Send a post
            </Button>
          ) : (
            <div className="h-newsletter-send">
              <div className="h-field">
                <label htmlFor={ids.post}>Post to send</label>
                <Select id={ids.post} value={pick} options={pages.map((p) => ({ value: p.path, label: p.title, hint: p.date || undefined }))} onChange={setPick} />
                {sentBefore && <p className="h-help">Already sent on {new Date(sentBefore.sentAt).toLocaleDateString()}.</p>}
              </div>
              <div className="h-row-actions">
                <Button aria-disabled={!!busy || !page} loading={busy === 'test'} onClick={() => page && !busy && void act('test', async () => `Sent a test to ${(await api.test(site.id, pageAsEmail(page, siteUrl))).to}.`)}>
                  Send me a test
                </Button>
                <Button variant="primary" aria-disabled={!!busy || !page || !active || !isPublic} loading={busy === 'send'} onClick={() => page && !busy && active && isPublic && setConfirm(true)}>
                  Send to {active} {active === 1 ? 'person' : 'people'}
                </Button>
              </div>
            </div>
          )}
          {msg && (
            <p className={msg.ok ? 'h-publish-status' : 'h-form-error'} role={msg.ok ? 'status' : 'alert'}>
              <Icon name={msg.ok ? 'checkCircle' : 'alert'} size={14} /> {msg.text}
            </p>
          )}
          {msg?.unverified && email && (
            <button type="button" className="h-btn" onClick={() => void api.resendConfirmation(email).then(() => setMsg({ ok: true, text: `Sent a new link to ${email}.` }), (e) => setMsg({ ok: false, text: (e as Error).message }))}>
              Send the link again
            </button>
          )}
          {info && info.issues.length > 0 && (
            <div className="h-newsletter-issues">
              <h4>Sent</h4>
              <ul>
                {info.issues.slice(0, 8).map((i) => (
                  <li key={i.id}>
                    <span>{i.subject}</span>
                    <small>
                      {new Date(i.sentAt).toLocaleDateString()} · {i.done ? `${i.sent} sent${i.failed ? `, ${i.failed} failed` : ''}` : `sending ${i.sent + i.failed} of ${i.recipients}`}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {info && info.subscribers.length > 0 && (
            <details className="h-newsletter-subs">
              <summary>Subscribers</summary>
              <ul>
                {info.subscribers
                  .filter((s) => s.status !== 'unsubscribed')
                  .map((s) => (
                    <li key={s.id}>
                      <span>{s.email}</span>
                      {s.status === 'pending' && <small>Not confirmed</small>}
                      <button type="button" className="h-icon-btn" aria-label={`Remove ${s.email}`} data-tip="Remove" onClick={() => void api.remove(site.id, s.id).then(load)}>
                        <Icon name="x" size={14} />
                      </button>
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </>
      )}
      <Confirm
        open={confirm}
        tone="primary"
        title={`Send “${page?.title ?? ''}” to ${active} ${active === 1 ? 'person' : 'people'}?`}
        body={sentBefore ? 'You sent this post before. Everyone gets it again.' : 'It goes out now and can’t be taken back.'}
        action="Send"
        onResult={(ok) => {
          setConfirm(false)
          if (ok && page) void act('send', async () => (await api.send(site.id, pageAsEmail(page, siteUrl), !!sentBefore), `Sending to ${active} ${active === 1 ? 'person' : 'people'}.`))
        }}
      />
    </section>
  )
}

/** Careers sites: applications come into the vault as candidate notes */
function CareersSettings({ retention, onRetention }: { retention: number; onRetention(months: number): void }) {
  const store = useStore()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const id = useId()
  const pull = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const n = await pullApplications(store)
      setMsg({ ok: true, text: n ? `Brought in ${n} ${n === 1 ? 'application' : 'applications'}.` : 'No new applications.' })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="h-publish-section" id="h-publish-applications" aria-labelledby={id}>
      <h3 id={id}>Applications</h3>
      <p className="h-help">
        Each application becomes a note in <strong>{CANDIDATES}</strong>, with the resume next to it, and is then deleted from the server. Hatch checks for new ones every 10 minutes while it’s open. Track them on the board by moving cards between stages.
      </p>
      <div className="h-row-actions">
        <Button loading={busy} onClick={() => void pull()}>
          Check for applications
        </Button>
        <button type="button"
          className="h-btn"
          onClick={() => {
            store.closeSettings()
            store.openBoard(CANDIDATES)
          }}
        >
          Open the board
        </button>
      </div>
      {msg && (
        <p className={msg.ok ? 'h-publish-status' : 'h-form-error'} role={msg.ok ? 'status' : 'alert'}>
          <Icon name={msg.ok ? 'checkCircle' : 'alert'} size={14} /> {msg.text}
        </p>
      )}
      <div className="h-publish-row">
        <span className="h-studio-label">Keep candidates</span>
        <Segmented label="Keep candidates" value={String(retention)} options={RETENTION_MONTHS.map((m) => ({ value: String(m), label: m ? `${m} months` : 'Until deleted' }))} onChange={(v) => onRetention(Number(v))} />
      </div>
      <p className="h-help">
        {retention
          ? `Counted from when someone was rejected or their process ended, or from when they applied if it never did. People past it are listed on the board, and are deleted only when you say so. Hired people are never listed.`
          : 'Candidates stay until someone deletes them. Pick a period to have the board list the ones you’ve kept longer than that.'}
      </p>
    </section>
  )
}
