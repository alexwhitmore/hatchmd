import { Button, Icon, IconButton, LivePeerList, Menu, type MenuEntry, TitleField } from '@hatch/app/ui'
import type { LiveView } from '@hatch/live'
import type { TextAnchor } from '@hatch/editor'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { attempt, copyLink, download, downloadSite, downloadZip, newPage } from './actions.ts'
import { CommentsPanel } from './Comments.tsx'
import { Editor } from './Editor.tsx'
import { HistoryPanel } from './History.tsx'
import { useFollows, useStars } from './hooks.ts'
import { useComments } from './useComments.ts'
import { TEMPLATES, TRASH } from '@hatch/wiki-model'
import { ago, go, routeHref, useCanEdit, useSession, useVaultVersion } from './state.ts'

export function PageView({ path, thread }: { path: string; thread?: string }) {
  const session = useSession()
  const { wiki, me, ask, pickPlace, site } = session
  useVaultVersion()
  const stars = useStars()
  const page = wiki.page(path)
  // In a shared wiki, a collection you can only read shows its pages without the editing controls
  const canEdit = useCanEdit(path)
  const canStar = useCanEdit('.hatch/wiki/stars/')
  const canFollow = useCanEdit('.hatch/wiki/inbox/')
  const follows = useFollows()
  const following = follows.includes(path)
  // Followed through the collection or a page it's inside: unfollow there
  const followedAbove = !following && wiki.inbox.followed(path, follows)
  const name = page?.title ?? ''
  const [title, setTitle] = useState(name)
  // Renamed here or elsewhere: show the new name
  const [shown, setShown] = useState(name)
  if (shown !== name) {
    setShown(name)
    setTitle(name)
  }
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [sharing, setSharing] = useState<HTMLElement | null>(null)
  // Which link was just copied, said on the Share button for a moment
  const [copied, setCopied] = useState<'link' | 'public' | null>(null)
  const flash = (what: 'link' | 'public') => {
    setCopied(what)
    setTimeout(() => setCopied(null), 2000)
  }
  // Who else is editing this page right now (a page this device can change, in a wiki that syncs)
  const [live, setLive] = useState<{ path: string; view: LiveView | null } | null>(null)
  // Comments: the panel beside the page, the thread looked at, text picked for a new one
  const { file, broken } = useComments(path)
  // A link to a thread (a mention on Home) opens it beside the page
  // What's beside the page: its comments, its history, or nothing
  const [side, setSide] = useState<'comments' | 'history' | null>(thread ? 'comments' : null)
  const panel = side === 'comments'
  const setPanel = (on: boolean) => setSide(on ? 'comments' : null)
  const [active, setActive] = useState<string | null>(thread ?? null)
  const [reveal, setReveal] = useState<{ id: string } | null>(thread ? { id: thread } : null)
  const [shownThread, setShownThread] = useState(thread)
  if (shownThread !== thread) {
    setShownThread(thread)
    if (thread) {
      setPanel(true)
      setActive(thread)
      setReveal({ id: thread })
    }
  }
  const [draft, setDraft] = useState<TextAnchor | null>(null)
  const [found, setFound] = useState<readonly string[]>([])
  const comments = {
    threads: file.threads,
    active,
    draft,
    reveal,
    onComment: (sel: TextAnchor) => {
      setDraft(sel)
      setActive(null)
      setPanel(true)
    },
    onClick: (id: string) => {
      setActive(id)
      setPanel(true)
    },
    onFound: (ids: string[]) => setFound((was) => (was.length === ids.length && was.every((x, i) => x === ids[i]) ? was : ids)),
  }
  const openCount = file.threads.filter((t) => !t.resolved).length
  // The page as it is when opened is kept as a version (unless it's the newest already), so the first edit can be undone from History
  const { history } = session
  useEffect(() => {
    void wiki.vault.read(path).then(
      (text) => history.snapshot(path, text),
      () => {},
    )
  }, [wiki, history, path])
  // A page just made is named Untitled: its title is ready to type over
  const opened = useRef(name)
  useEffect(() => {
    if (/^Untitled( \d+)?$/.test(opened.current)) document.querySelector<HTMLTextAreaElement>('.t-title')?.select()
  }, [])

  if (!page) return <Missing path={path} />
  const collection = wiki.collection(page.collection)
  const starred = stars.includes(path)
  const pinned = !!collection?.pinned.includes(path)
  const children = wiki.children(path, me)
  const backlinks = wiki.backlinks(path).filter((n) => n.path !== path)

  const rename = async () => {
    if (!title.trim() || title.trim() === page.title) return setTitle(page.title)
    try {
      go({ kind: 'page', path: await wiki.rename(path, title) }, true)
    } catch {
      setTitle(page.title)
    }
  }
  const setIcon = async () => {
    const icon = await ask('Page icon', 'An emoji', { initial: page.icon ?? '', action: 'Set' })
    if (icon !== null) await wiki.setProps(path, { icon: icon || undefined })
  }
  const move = async () => {
    const to = await pickPlace(`Move "${page.title}"`, { not: path })
    if (to) go({ kind: 'page', path: await wiki.move(path, to) }, true)
  }
  // On the web from the server: the page's address on the wiki's site, for anyone
  const hosted = site.hosted()
  const publicLink: MenuEntry[] =
    page.public && hosted
      ? [
          {
            label: 'Copy public link',
            icon: 'link',
            onSelect: () =>
              attempt(
                session,
                site.pageUrl(path).then(async (url) => {
                  if (!url) throw new Error('The site has this page after its next update')
                  await navigator.clipboard.writeText(url)
                  flash('public')
                }),
                "Couldn't copy the public link",
              ),
          },
        ]
      : []
  // Put on the web: the first page makes the wiki's site, signed in to a server; after that it follows on its own
  const onTheWeb = () => (site.canPublish() && (hosted || wiki.publicPages().length) ? site.publish() : undefined)
  // Once the wiki is on the web, only the browser that put it there updates the site: from anywhere else the change syncs and goes up from there
  const elsewhere = !!hosted && !site.canPublish()
  const shareItems: MenuEntry[] = [
    {
      label: 'Copy link',
      icon: 'link',
      onSelect: () =>
        attempt(
          session,
          copyLink(path).then(() => flash('link')),
          "Couldn't copy the link",
        ),
    },
    'separator',
    {
      label: page.draft ? 'Public on the web (publish the draft first)' : elsewhere ? 'Public on the web (the site updates from its owner’s browser)' : 'Public on the web',
      icon: 'eye',
      checked: page.public,
      disabled: page.draft && !page.public,
      onSelect: () => attempt(session, wiki.setPublic(path, !page.public, page.public).then(onTheWeb), "Couldn't change who can see the page"),
    },
    ...(!page.public && children.length && !page.draft
      ? [
          {
            label: 'Public, with the pages inside',
            icon: 'eye' as const,
            onSelect: () => attempt(session, wiki.setPublic(path, true, true).then(onTheWeb), "Couldn't put the pages on the web"),
          },
        ]
      : []),
    ...publicLink,
    { label: 'Download the public site (.zip)', icon: 'open', onSelect: () => attempt(session, downloadSite(session), "Couldn't build the site") },
  ]
  // Following: comments on the page and changes to it (and to the pages inside) reach your inbox
  const followItem: MenuEntry[] =
    page.template || !canFollow || !me || followedAbove
      ? []
      : [
          {
            label: following ? 'Unfollow' : 'Follow',
            icon: 'mail',
            checked: following,
            onSelect: () => attempt(session, wiki.inbox.setFollow(me, path, !following), "Couldn't change what you follow"),
          },
        ]
  const items: MenuEntry[] = !canEdit
    ? [
        { label: 'Download as Markdown', icon: 'open', onSelect: () => void download(session, path) },
        ...(children.length
          ? [{ label: 'Download with pages inside (.zip)', icon: 'open' as const, onSelect: () => attempt(session, downloadZip(session, path), "Couldn't download the pages") }]
          : []),
        ...(page.template ? [] : [{ label: 'History', icon: 'history' as const, onSelect: () => setSide('history') }]),
        ...followItem,
      ]
    : page.template
      ? [
          { label: 'New page from this template', icon: 'plus', onSelect: () => void fromTemplate(session, path) },
          { label: 'Download as Markdown', icon: 'open', onSelect: () => void download(session, path) },
          'separator',
          {
            label: 'Delete',
            icon: 'trash',
            danger: true,
            onSelect: () =>
              attempt(
                session,
                wiki.trash(path, me).then(() => go({ kind: 'templates' }, true)),
                "Couldn't delete the page",
              ),
          },
        ]
      : [
          { label: 'New page inside', icon: 'plus', onSelect: () => void newPage(session, path) },
          { label: 'Set icon', icon: 'smile', onSelect: () => void setIcon() },
          { label: pinned ? 'Unpin from collection' : 'Pin to collection', icon: 'star', onSelect: () => attempt(session, wiki.setPinned(path, !pinned), "Couldn't pin the page") },
          {
            label: page.fullWidth ? 'Normal width' : 'Full width',
            icon: 'expand',
            onSelect: () => attempt(session, wiki.setProps(path, { fullWidth: page.fullWidth ? undefined : true }), "Couldn't change the page"),
          },
          'separator',
          { label: 'Move', icon: 'folderOpen', onSelect: () => attempt(session, move(), "Couldn't move the page") },
          { label: 'Move up', icon: 'back', onSelect: () => attempt(session, wiki.nudge(path, -1, me), "Couldn't move the page") },
          { label: 'Move down', icon: 'forward', onSelect: () => attempt(session, wiki.nudge(path, 1, me), "Couldn't move the page") },
          {
            label: 'Duplicate',
            icon: 'copy',
            onSelect: () =>
              attempt(
                session,
                wiki.duplicate(path, { by: me, children: children.length > 0 }).then((p) => go({ kind: 'page', path: p })),
                "Couldn't duplicate the page",
              ),
          },
          {
            label: 'Save as template',
            icon: 'cards',
            onSelect: () =>
              attempt(
                session,
                wiki.saveAsTemplate(path).then((p) => go({ kind: 'page', path: p })),
                "Couldn't save the template",
              ),
          },
          { label: 'Download as Markdown', icon: 'open', onSelect: () => void download(session, path) },
          ...(children.length
            ? [{ label: 'Download with pages inside (.zip)', icon: 'open' as const, onSelect: () => attempt(session, downloadZip(session, path), "Couldn't download the pages") }]
            : []),
          { label: 'History', icon: 'history', onSelect: () => setSide('history') },
          ...followItem,
          'separator',
          page.archived
            ? { label: 'Restore from archive', icon: 'undo', onSelect: () => attempt(session, wiki.unarchive(path), "Couldn't restore the page") }
            : { label: 'Archive', icon: 'folder', onSelect: () => attempt(session, wiki.archive(path), "Couldn't archive the page") },
          {
            label: 'Delete',
            icon: 'trash',
            danger: true,
            onSelect: () =>
              attempt(
                session,
                wiki.trash(path, me).then(() => go({ kind: 'collection', folder: page.collection }, true)),
                "Couldn't delete the page",
              ),
          },
        ]

  // Some actions also write elsewhere: pinning the collection's overview, a template, the trash. Offered only where those are allowed too
  const writesElsewhere: Record<string, string> = {
    'Pin to collection': `${page.collection}.md`,
    'Unpin from collection': `${page.collection}.md`,
    'Save as template': `${TEMPLATES}/`,
    Delete: `${TRASH}/`,
  }
  const allowed = items.filter((i) => i === 'separator' || !(i.label in writesElsewhere) || session.cloud.canWrite(writesElsewhere[i.label]!))

  return (
    <div className={`w-page-wrap${side && !page.template ? ' has-comments' : ''}`}>
      <article className={`t-page w-page${page.fullWidth ? ' w-page-wide' : ''}`}>
        <div className="w-page-bar">
          <nav className="t-crumbs" aria-label="Breadcrumbs">
            {page.template ? (
              <a href={routeHref({ kind: 'templates' })}>Templates</a>
            ) : (
              <a href={routeHref({ kind: 'collection', folder: page.collection })}>
                {collection?.icon ? <span className="w-emoji">{collection.icon} </span> : null}
                {page.collection}
              </a>
            )}
            {page.parents.map((c) => (
              <span key={c.path} className="t-crumb">
                <span aria-hidden="true">/</span>
                <a href={routeHref({ kind: 'page', path: c.path })}>{c.title}</a>
              </span>
            ))}
          </nav>
          <div className="t-head-actions">
            <div className="w-live">
              <LivePeerList view={live?.path === path ? live.view : null} />
            </div>
            {page.draft && canEdit ? (
              <Button size="sm" variant="primary" onClick={() => attempt(session, wiki.publish(path), "Couldn't publish the page")}>
                Publish
              </Button>
            ) : null}
            {page.template || !canStar ? null : (
              <IconButton
                icon={starred ? 'starFilled' : 'star'}
                label={starred ? 'Remove star' : 'Star'}
                aria-pressed={starred}
                onClick={() => attempt(session, wiki.setStar(me, path, !starred), "Couldn't change the star")}
              />
            )}
            {page.template ? null : (
              <Button size="sm" variant="ghost" icon={page.public ? 'eye' : 'link'} aria-haspopup="menu" aria-expanded={!!sharing} onClick={(e) => setSharing(sharing ? null : e.currentTarget)}>
                {copied === 'public' ? 'Public link copied' : copied ? 'Link copied' : page.public ? 'Public' : 'Share'}
              </Button>
            )}
            {sharing ? <Menu anchor={sharing} label="Share" items={canEdit ? shareItems : [shareItems[0]!, ...publicLink]} onClose={() => setSharing(null)} /> : null}
            {page.template ? null : (
              <Button size="sm" variant="ghost" icon="comment" aria-pressed={panel} aria-label={openCount ? `Comments, ${openCount} open` : 'Comments'} onClick={() => setPanel(!panel)}>
                {openCount ? String(openCount) : null}
              </Button>
            )}
            <IconButton icon="more" label="Page actions" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)} />
            {menu ? <Menu anchor={menu} label="Page actions" items={allowed} onClose={() => setMenu(null)} /> : null}
          </div>
        </div>
        {page.archived ? (
          <p className="w-banner" role="status">
            <Icon name="folder" size={16} />
            <span>Archived on {page.archived}. It's out of the sidebar and search.</span>
            {canEdit ? (
              <Button size="sm" onClick={() => attempt(session, wiki.unarchive(path), "Couldn't restore the page")}>
                Restore
              </Button>
            ) : null}
          </p>
        ) : null}
        {page.template ? (
          <p className="w-banner" role="status">
            <Icon name="cards" size={16} />
            <span>
              A template. {'{{title}}'}, {'{{date}}'} and {'{{author}}'} are filled in on each new page.
            </span>
            <Button size="sm" onClick={() => void fromTemplate(session, path)}>
              Use
            </Button>
          </p>
        ) : null}
        {page.icon ? (
          <button type="button" className="w-page-icon" aria-label="Change icon" disabled={!canEdit} onClick={() => void setIcon()}>
            {page.icon}
          </button>
        ) : null}
        {canEdit ? <TitleField value={title} onChange={setTitle} onCommit={() => void rename()} onCancel={() => setTitle(page.title)} /> : <h1 className="t-title">{page.title}</h1>}
        <p className="t-quiet w-byline">
          {page.draft ? <span className="w-badge">Draft</span> : null}
          {canEdit ? null : <span className="w-badge">View only</span>}
          {page.public ? <span className="w-badge">On the web</span> : null}
          {page.createdBy ? <span>{page.createdBy}</span> : null}
          {page.createdBy ? <span aria-hidden="true">·</span> : null}
          <time dateTime={new Date(page.mtime).toISOString()} data-tip={new Date(page.mtime).toLocaleString()}>
            Updated {ago(page.mtime).toLowerCase()}
          </time>
        </p>
        <Editor path={path} placeholder="Write, or type / for blocks" readOnly={!canEdit} comments={page.template ? undefined : comments} onLive={(view) => setLive({ path, view })} />
        {children.length ? (
          <section className="t-related" aria-labelledby="w-inside">
            <div className="t-related-head">
              <h2 id="w-inside">Pages inside</h2>
              {canEdit ? (
                <Button size="sm" variant="ghost" icon="plus" onClick={() => void newPage(session, path)}>
                  Add page
                </Button>
              ) : null}
            </div>
            <ul>
              {children.map((c) => (
                <li key={c.path}>
                  <a className="t-row" href={routeHref({ kind: 'page', path: c.path })}>
                    {c.icon ? <span className="w-emoji">{c.icon}</span> : null}
                    <span className="t-row-title">{c.title}</span>
                    {c.children.length ? <span className="t-quiet">{c.children.length === 1 ? '1 page' : `${c.children.length} pages`}</span> : null}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {backlinks.length ? (
          <section className="t-related" aria-labelledby="w-backlinks">
            <h2 id="w-backlinks">Linked from</h2>
            <ul>
              {backlinks.map((n) => (
                <li key={n.path}>
                  <a className="t-row" href={routeHref({ kind: 'page', path: n.path })}>
                    <span className="t-row-title">{n.name}</span>
                    <span className="t-quiet">{n.path.split('/')[0]!.replace(/\.md$/i, '')}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
      {side === 'history' && !page.template ? <HistoryPanel path={path} onClose={() => setSide(null)} /> : null}
      {panel && !page.template ? (
        <CommentsPanel
          path={path}
          file={file}
          broken={broken}
          found={found}
          active={active}
          draft={draft}
          onSelect={(id) => {
            setActive(id)
            setReveal({ id })
          }}
          onDraftDone={(id) => {
            setDraft(null)
            if (id) setActive(id)
          }}
          onClose={() => {
            setPanel(false)
            setActive(null)
            setDraft(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Pick where a new page from this template goes, then open it */
async function fromTemplate(s: ReturnType<typeof useSession>, template: string) {
  const to = await s.pickPlace('New page from template', { action: 'Create' })
  if (to) await newPage(s, to, template)
}

function Missing({ path }: { path: string }) {
  const { wiki } = useSession()
  // What was typed when the page went away is kept: it says so when the copy lands
  const kept = useSyncExternalStore(
    (fn) => wiki.notes.onRecovered(fn),
    () => wiki.notes.recovered(path),
  )
  return (
    <div className="t-page">
      <p className="t-quiet">This page isn't here any more. It may be in the trash, or moved by someone without Hatch.</p>
      {kept ? (
        <p className="t-quiet" role="status">
          What you'd typed and not saved yet is kept in {kept}.
        </p>
      ) : null}
      <p>
        <a href={routeHref({ kind: 'trash' })}>Open the trash</a>
      </p>
    </div>
  )
}
