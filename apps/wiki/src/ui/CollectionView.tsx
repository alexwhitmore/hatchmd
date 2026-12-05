import { Button, IconButton, Menu, Segmented } from '@hatch/app/ui'
import type { Collection } from '@hatch/wiki-model'
import { useState } from 'react'
import { attempt, downloadZip, newPage } from './actions.ts'
import { Editor } from './Editor.tsx'
import { useMembers } from '@hatch/react'
import { AccessDialog } from './Access.tsx'
import { useFollows } from './hooks.ts'
import { ago, routeHref, useCanEdit, useCloud, useSession, useVaultVersion } from './state.ts'

const SORTS: { value: Collection['sort']; label: string }[] = [
  { value: 'manual', label: 'Manual' },
  { value: 'title', label: 'A to Z' },
  { value: 'updated', label: 'Recent' },
]

/** A collection: what it's for (its overview page), pinned pages, then its pages */
export function CollectionView({ folder }: { folder: string }) {
  const session = useSession()
  const { wiki, me, ask } = session
  useVaultVersion()
  const c = wiki.collection(folder)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [access, setAccess] = useState(false)
  const canEdit = useCanEdit(`${folder}/`)
  const canFollow = useCanEdit('.hatch/wiki/inbox/')
  const following = useFollows().includes(folder)
  const cloud = useCloud()
  const team = cloud.sync.remote ? session.cloud.team() : null
  const members = useMembers(team)
  const manages = members.me?.role === 'owner' || members.me?.role === 'manager'
  if (!c) return <div className="t-page t-quiet">There's no collection called {folder}.</div>
  const pages = wiki.children(folder, me)
  const pinned = c.pinned.flatMap((p) => wiki.page(p) ?? [])

  const setIcon = async () => {
    const icon = await ask('Collection icon', 'An emoji', { initial: c.icon ?? '', action: 'Set' })
    if (icon === null) return
    if (!wiki.vault.has(c.overview)) await wiki.vault.write(c.overview, '')
    await wiki.setProps(c.overview, { icon: icon || undefined })
  }
  const setSort = async (sort: Collection['sort']) => {
    if (!wiki.vault.has(c.overview)) await wiki.vault.write(c.overview, '')
    await wiki.setProps(c.overview, { sort: sort === 'manual' ? undefined : sort })
  }

  return (
    <div className="t-page">
      <header className="t-head">
        <h1 className="w-collection-title">
          {c.icon ? <span className="w-emoji">{c.icon}</span> : null}
          {c.name}
        </h1>
        <div className="t-head-actions">
          {canEdit ? (
            <Button size="sm" variant="primary" icon="plus" onClick={() => void newPage(session, folder)}>
              New page
            </Button>
          ) : (
            <span className="w-badge">View only</span>
          )}
          <IconButton icon="more" label="Collection actions" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)} />
          {menu ? (
            <Menu
              anchor={menu}
              label="Collection actions"
              items={[
                ...(canEdit ? [{ label: 'Set icon', icon: 'smile' as const, onSelect: () => void setIcon() }] : []),
                ...(team && manages ? [{ label: 'Access', icon: 'lock' as const, onSelect: () => setAccess(true) }] : []),
                { label: 'Download as .zip', icon: 'open', onSelect: () => attempt(session, downloadZip(session, folder), "Couldn't download the collection") },
                ...(canFollow && session.me
                  ? [
                      {
                        label: following ? 'Unfollow' : 'Follow',
                        icon: 'mail' as const,
                        checked: following,
                        onSelect: () => attempt(session, wiki.inbox.setFollow(session.me, folder, !following), "Couldn't change what you follow"),
                      },
                    ]
                  : []),
              ]}
              onClose={() => setMenu(null)}
            />
          ) : null}
        </div>
      </header>
      {team && manages ? <AccessDialog team={team} folder={folder} name={c.name} open={access} onClose={() => setAccess(false)} /> : null}
      {/* What the collection is for: its overview note, edited in place */}
      {wiki.vault.has(c.overview) ? <Editor path={c.overview} placeholder="What this collection is for" readOnly={!canEdit} /> : null}
      {pinned.length ? (
        <section className="t-related" aria-labelledby="w-pinned">
          <h2 id="w-pinned">Pinned</h2>
          <ul className="w-cards">
            {pinned.map((p) => (
              <li key={p.path}>
                <a className="w-card" href={routeHref({ kind: 'page', path: p.path })}>
                  <span className="w-card-icon" aria-hidden>
                    {p.icon ?? '📄'}
                  </span>
                  <span className="w-card-title">{p.title}</span>
                  <span className="t-quiet">Updated {ago(p.mtime).toLowerCase()}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="t-related" aria-labelledby="w-pages">
        <div className="t-related-head">
          <h2 id="w-pages">Pages</h2>
          {canEdit ? <Segmented label="Order" value={c.sort} options={SORTS} onChange={(s) => void setSort(s)} /> : null}
        </div>
        {pages.length ? (
          <ul>
            {pages.map((n) => {
              const p = wiki.page(n.path)
              return (
                <li key={n.path}>
                  <a className="t-row" href={routeHref({ kind: 'page', path: n.path })}>
                    {n.icon ? <span className="w-emoji">{n.icon}</span> : null}
                    <span className="t-row-title">{n.title}</span>
                    {p?.draft ? <span className="w-badge">Draft</span> : null}
                    {n.children.length ? <span className="t-quiet">{n.children.length === 1 ? '1 page' : `${n.children.length} pages`}</span> : null}
                    {p ? <span className="t-quiet t-when">{ago(p.mtime)}</span> : null}
                  </a>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="t-quiet">No pages yet. New page starts one.</p>
        )}
      </section>
    </div>
  )
}
