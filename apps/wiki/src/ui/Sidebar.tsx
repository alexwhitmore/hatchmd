import { Icon, IconButton, Keys, Menu } from '@hatch/app/ui'
import type { Collection, PageNode } from '@hatch/wiki-model'
import { useEffect, useState } from 'react'
import { setOpen, useInbox, useOpenRows, useStars } from './hooks.ts'
import { attempt, importCollection, newPage, pickFiles } from './actions.ts'
import { go, isMac, type Route, routeHref, useCanEdit, useCloud, useSession, useVaultVersion } from './state.ts'

/** Where a dragged page lands: before or after a row, or inside it */
type Drop = { path: string; at: 'before' | 'after' | 'inside' }
const DRAG = 'application/x-hatch-wiki-page'

export function Sidebar({ route, onPickFolder, onClose }: { route: Route; onPickFolder: (() => void) | null; onClose(): void }) {
  const session = useSession()
  const { wiki, me, ask } = session
  useVaultVersion()
  const stars = useStars()
  const unread = useInbox().filter((i) => i.unread).length
  const info = wiki.info()
  const collections = wiki.collections()
  const drafts = me ? wiki.drafts(me).length : 0
  const here = routeHref(route).split('?')[0]
  const current = (r: Route) => routeHref(r) === here

  const newCollection = async () => {
    const name = await ask('New collection', 'Collection name')
    if (name?.trim()) go({ kind: 'collection', folder: (await wiki.createCollection(name)).folder })
  }
  // A new page goes in the collection you're in, else the first one
  const inCollection = route.kind === 'page' ? route.path.split('/')[0] : route.kind === 'collection' ? route.folder : collections[0]?.folder
  const canAddHere = useCanEdit(`${inCollection ?? ''}/`)
  // A new collection or an import is a new top folder: what your role in the whole wiki allows
  const canAddTop = useCanEdit('')
  const [workspace, setWorkspace] = useState<HTMLElement | null>(null)
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const addItems = [
    ...(inCollection && canAddHere ? [{ label: 'New page', icon: 'file' as const, onSelect: () => void newPage(session, inCollection) }] : []),
    ...(canAddTop
      ? [
          { label: 'New collection', icon: 'folder' as const, onSelect: () => void newCollection() },
          'separator' as const,
          { label: 'Import pages', icon: 'open' as const, onSelect: () => void importPages(false) },
          { label: 'Import a folder', icon: 'folderOpen' as const, onSelect: () => void importPages(true) },
        ]
      : []),
  ]
  // A Notion or Outline export, a .zip, Markdown or HTML files: they become a new collection
  const importPages = async (folder: boolean) => {
    const files = await pickFiles(folder)
    if (files) attempt(session, importCollection(session, files), "Couldn't import those pages")
  }

  return (
    <nav className="t-sidebar" aria-label="Wiki">
      <div className="h-sidebar-top">
        <button
          type="button"
          className="h-vault"
          aria-haspopup="menu"
          aria-expanded={!!workspace}
          aria-label={`${info.name}, wiki menu`}
          onClick={(e) => setWorkspace(workspace ? null : e.currentTarget)}
        >
          <span className="h-vault-name">{info.name}</span>
          <Icon name="chevronDown" size={12} />
        </button>
        {workspace ? (
          <Menu
            anchor={workspace}
            label="Wiki"
            items={[...(onPickFolder ? [{ label: 'Open a folder', icon: 'folderOpen' as const, onSelect: onPickFolder }, 'separator' as const] : []), ...addItems]}
            onClose={() => setWorkspace(null)}
          />
        ) : null}
        {addItems.length ? (
          <IconButton icon="plus" label="New" tooltip="New page or collection" aria-haspopup="menu" aria-expanded={!!adding} onClick={(e) => setAdding(adding ? null : e.currentTarget)} />
        ) : null}
        {adding ? <Menu anchor={adding} label="New" items={addItems} onClose={() => setAdding(null)} /> : null}
        <span className="t-phone-only">
          <IconButton icon="x" label="Close sidebar" onClick={onClose} />
        </span>
      </div>
      <a className="h-search-btn" href={routeHref({ kind: 'search', q: '' })} aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}>
        <Icon name="search" size={14} />
        <span>Search</span>
        <Keys hotkey="Mod-k" isMac={isMac} />
      </a>

      <div className="t-scroll">
        <ul className="w-nav">
          <NavLink icon="list" label="Home" to={{ kind: 'home' }} current={current({ kind: 'home' })} />
          <NavLink icon="mail" label="Inbox" hint={unread ? String(unread) : undefined} to={{ kind: 'inbox' }} current={current({ kind: 'inbox' })} />
          <NavLink icon="edit" label="Drafts" hint={drafts ? String(drafts) : undefined} to={{ kind: 'drafts' }} current={current({ kind: 'drafts' })} />
          <NavLink icon="cards" label="Templates" to={{ kind: 'templates' }} current={current({ kind: 'templates' })} />
        </ul>
        {stars.length ? (
          <Section title="Starred">
            {stars.map((p) => {
              const n = wiki.vault.get(p)
              return n ? (
                <NavLink
                  key={p}
                  icon="star"
                  emoji={typeof n.frontmatter.icon === 'string' ? n.frontmatter.icon : undefined}
                  label={n.name}
                  to={{ kind: 'page', path: p }}
                  current={current({ kind: 'page', path: p })}
                />
              ) : null
            })}
          </Section>
        ) : null}
        <Section title="Collections" onAdd={canAddTop ? () => void newCollection() : undefined} addLabel="New collection">
          {collections.map((c) => (
            <CollectionTree key={c.folder} collection={c} route={route} />
          ))}
        </Section>
        <ul className="w-nav">
          <NavLink icon="folder" label="Archive" to={{ kind: 'archive' }} current={current({ kind: 'archive' })} />
          <NavLink icon="trash" label="Trash" to={{ kind: 'trash' }} current={current({ kind: 'trash' })} />
        </ul>
      </div>

      <div className="t-sidebar-foot">
        <Who />
      </div>
    </nav>
  )
}

function Section({ title, onAdd, addLabel, children }: { title: string; onAdd?(): void; addLabel?: string; children: React.ReactNode }) {
  const [shut, setShut] = useState(false)
  return (
    <section className="h-side-list" aria-label={title}>
      <div className="t-side-head">
        <h2 className="t-side-title">
          <button type="button" className="h-side-head" aria-expanded={!shut} onClick={() => setShut(!shut)}>
            <Icon name="chevron" size={12} className={`h-chevron ${shut ? '' : 'open'}`} />
            {title}
          </button>
        </h2>
        {onAdd && addLabel ? <IconButton icon="plus" label={addLabel} size="sm" onClick={onAdd} /> : null}
      </div>
      {shut ? null : <ul>{children}</ul>}
    </section>
  )
}

type IconName = 'list' | 'mail' | 'edit' | 'cards' | 'star' | 'folder' | 'trash' | 'file'

function NavLink({ icon, emoji, label, hint, to, current }: { icon: IconName; emoji?: string; label: string; hint?: string; to: Route; current: boolean }) {
  return (
    <li>
      <a className="h-tree-row" href={routeHref(to)} aria-current={current ? 'page' : undefined}>
        <span className="h-tree-icon" aria-hidden>
          {emoji ? <span className="w-emoji">{emoji}</span> : <Icon name={icon} size={16} />}
        </span>
        <span className="h-tree-label">{label}</span>
        {hint ? <span className="h-side-count">{hint}</span> : null}
      </a>
    </li>
  )
}

/** A collection and its pages, as a tree you can fold, and drag pages around in */
function CollectionTree({ collection, route }: { collection: Collection; route: Route }) {
  const session = useSession()
  const { wiki, me, fail } = session
  const open = useOpenRows()
  const nodes = wiki.children(collection.folder, me)
  const at = route.kind === 'page' ? route.path : null
  // Opening a page unfolds it and its parents, so it and its sub-pages show in the tree. They can be folded again
  useEffect(() => {
    if (!at || !at.startsWith(`${collection.folder}/`)) return
    const parts = at.replace(/\.md$/, '').split('/')
    setOpen(collection.folder, true)
    for (let i = 2; i <= parts.length; i++) setOpen(`${parts.slice(0, i).join('/')}.md`, true)
  }, [at, collection.folder])
  const isOpen = (p: string) => open.has(p)
  const [drop, setDrop] = useState<Drop | null>(null)
  const cur = route.kind === 'collection' && route.folder === collection.folder
  // A collection you can only read (a shared wiki's folder rules) has no add, drag or drop
  const canEdit = useCanEdit(`${collection.folder}/`)

  // A page's parent: the collection for its top pages, else the page whose folder it's in
  const parentOf = (p: string) => {
    const d = p.slice(0, p.lastIndexOf('/'))
    return d === collection.folder ? d : `${d}.md`
  }
  const onDrop = async (d: Drop, from: string) => {
    setDrop(null)
    if (!from || from === d.path) return
    try {
      let moved: string
      if (d.at === 'inside') {
        setOpen(d.path, true)
        moved = await wiki.move(from, d.path)
      } else {
        moved = await wiki.move(from, parentOf(d.path), d.at === 'before' ? { before: d.path } : { after: d.path })
      }
      if (at === from) go({ kind: 'page', path: moved }, true)
    } catch (e) {
      fail(e, "Couldn't move the page")
    }
  }

  return (
    <li className="w-collection">
      <div
        className="w-row-wrap"
        data-drop={drop?.path === collection.folder ? 'inside' : undefined}
        onDragOver={(e) => {
          if (!canEdit || !e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          setDrop({ path: collection.folder, at: 'inside' })
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          e.preventDefault()
          const from = e.dataTransfer.getData(DRAG)
          setDrop(null)
          if (from) void wiki.move(from, collection.folder).catch((err: unknown) => fail(err, "Couldn't move the page"))
        }}
      >
        <button
          type="button"
          className="w-fold"
          aria-label={isOpen(collection.folder) ? `Fold ${collection.name}` : `Unfold ${collection.name}`}
          aria-expanded={isOpen(collection.folder)}
          onClick={() => setOpen(collection.folder, !open.has(collection.folder))}
        >
          <Icon name="chevron" size={12} className={`h-chevron ${isOpen(collection.folder) ? 'open' : ''}`} />
        </button>
        <a className="h-tree-row w-tree-row" href={routeHref({ kind: 'collection', folder: collection.folder })} aria-current={cur ? 'page' : undefined}>
          <span className="h-tree-icon" aria-hidden>
            {collection.icon ? <span className="w-emoji">{collection.icon}</span> : <Icon name="folder" size={16} />}
          </span>
          <span className="h-tree-label">{collection.name}</span>
        </a>
        {canEdit ? (
          <span className="w-row-actions">
            <IconButton icon="plus" size="sm" label={`New page in ${collection.name}`} onClick={() => void newPage(session, collection.folder)} />
          </span>
        ) : null}
      </div>
      {isOpen(collection.folder) ? (
        <ul>
          {nodes.map((n) => (
            <PageItem key={n.path} node={n} depth={1} route={route} isOpen={isOpen} drop={drop} setDrop={setDrop} onDrop={onDrop} canEdit={canEdit} />
          ))}
          {!nodes.length ? <li className="w-tree-empty t-quiet">No pages yet</li> : null}
        </ul>
      ) : null}
    </li>
  )
}

function PageItem({
  node,
  depth,
  route,
  isOpen,
  drop,
  setDrop,
  onDrop,
  canEdit,
}: {
  node: PageNode
  depth: number
  route: Route
  isOpen(p: string): boolean
  drop: Drop | null
  setDrop(d: Drop | null): void
  onDrop(d: Drop, from: string): Promise<void>
  canEdit: boolean
}) {
  const session = useSession()
  const open = isOpen(node.path)
  const cur = route.kind === 'page' && route.path === node.path
  const has = node.children.length > 0
  return (
    <li>
      <div
        className="w-row-wrap"
        data-drop={drop?.path === node.path ? drop.at : undefined}
        draggable={canEdit}
        onDragStart={(e) => {
          e.stopPropagation()
          e.dataTransfer.setData(DRAG, node.path)
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragOver={(e) => {
          if (!canEdit || !e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          const y = (e.clientY - r.top) / r.height
          setDrop({ path: node.path, at: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' })
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const d = drop?.path === node.path ? drop : { path: node.path, at: 'inside' as const }
          void onDrop(d, e.dataTransfer.getData(DRAG))
        }}
        style={{ paddingLeft: depth * 12 }}
      >
        {has ? (
          <button type="button" className="w-fold" aria-label={open ? `Fold ${node.title}` : `Unfold ${node.title}`} aria-expanded={open} onClick={() => setOpen(node.path, !open)}>
            <Icon name="chevron" size={12} className={`h-chevron ${open ? 'open' : ''}`} />
          </button>
        ) : (
          <span className="w-fold" aria-hidden />
        )}
        <a className="h-tree-row w-tree-row" href={routeHref({ kind: 'page', path: node.path })} aria-current={cur ? 'page' : undefined}>
          <span className="h-tree-icon" aria-hidden>
            {node.icon ? <span className="w-emoji">{node.icon}</span> : <Icon name="file" size={16} />}
          </span>
          <span className="h-tree-label">{node.title}</span>
        </a>
        {canEdit ? (
          <span className="w-row-actions">
            <IconButton
              icon="plus"
              size="sm"
              label={`New page in ${node.title}`}
              onClick={() => {
                setOpen(node.path, true)
                void newPage(session, node.path)
              }}
            />
          </span>
        ) : null}
      </div>
      {has && open ? (
        <ul>
          {node.children.map((c) => (
            <PageItem key={c.path} node={c} depth={depth + 1} route={route} isOpen={isOpen} drop={drop} setDrop={setDrop} onDrop={onDrop} canEdit={canEdit} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/** Who you are here, at the foot like the notes app's account row: press it to switch, or for the team and sync */
function Who() {
  const { wiki, me, setMe, folder } = useSession()
  const cloud = useCloud()
  const [at, setAt] = useState<HTMLElement | null>(null)
  const sync = cloud.sync
  const where = sync.remote
    ? sync.status === 'syncing'
      ? 'Syncing'
      : sync.status === 'offline'
        ? 'Offline'
        : sync.status === 'error' || sync.status === 'held' || sync.status === 'locked'
          ? 'Sync needs you'
          : `Synced: ${sync.remote.name}`
    : folder
      ? `Folder: ${folder}`
      : 'Saved in this browser'
  const team = cloud.server ? [{ label: cloud.user ? 'Team and sync' : 'Sign in to share', icon: 'cloud' as const, onSelect: () => go({ kind: 'team' }) }] : []
  // Signed in, you are your account; otherwise pick a name the wiki knows
  const names = cloud.user ? [] : wiki.info().members.map((m) => ({ label: m, icon: m === me ? ('check' as const) : undefined, onSelect: () => setMe(m) }))
  return (
    <>
      <button
        type="button"
        className="h-row t-me"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`You are ${me || 'nobody yet'}. ${where}. ${cloud.user ? 'Team and sync' : 'Change who you are'}`}
        onClick={(e) => setAt(at ? null : e.currentTarget)}
      >
        <Icon name={sync.remote ? 'cloud' : 'user'} size={16} />
        <span className="t-me-text">
          <span className="t-me-name">{me || 'Choose who you are'}</span>
          <span className="t-where">{where}</span>
        </span>
        <Icon name="chevronDown" size={14} />
      </button>
      {at ? <Menu anchor={at} label="Who you are" items={[...names, ...(names.length && team.length ? ['separator' as const] : []), ...team]} onClose={() => setAt(null)} /> : null}
    </>
  )
}
