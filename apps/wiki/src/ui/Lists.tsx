import { Button, Confirm } from '@hatch/app/ui'
import type { NoteMeta } from '@hatch/vault'
import { TEMPLATES } from '@hatch/wiki-model'
import { useState } from 'react'
import { attempt, newPage } from './actions.ts'
import { useTrash } from './hooks.ts'
import { ago, go, routeHref, useCanEdit, useCloud, useSession, useVaultVersion } from './state.ts'

/** A page in a list: its name, where it is, when it changed, and what can be done to it here */
function PageRow({ n, children }: { n: NoteMeta; children?: React.ReactNode }) {
  return (
    <li className="w-list-row">
      <a className="t-row" href={routeHref({ kind: 'page', path: n.path })}>
        <span className="t-row-title">{n.name}</span>
        <span className="t-quiet">{n.path.split('/')[0]!.replace(/\.md$/i, '')}</span>
        <span className="t-quiet t-when">{ago(n.mtime)}</span>
      </a>
      {children}
    </li>
  )
}

export function DraftsView() {
  const session = useSession()
  const { wiki, me } = session
  useVaultVersion()
  const drafts = me ? wiki.drafts(me) : []
  // Read again as access changes: a draft in a collection you can only read can't be published from here
  useCloud()
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Drafts</h1>
      </header>
      <p className="t-quiet">
        {session.cloud.snapshot().sync.remote
          ? "Your drafts stay out of everyone's lists and search until you publish them. In a shared wiki, people who can read the collection can still open one by its link."
          : 'Only you see your drafts until you publish them.'}
      </p>
      {drafts.length ? (
        <ul className="w-list">
          {drafts.map((n) => (
            <PageRow key={n.path} n={n}>
              {session.cloud.canWrite(n.path) ? (
                <Button size="sm" onClick={() => attempt(session, wiki.publish(n.path), "Couldn't publish the page")}>
                  Publish
                </Button>
              ) : null}
            </PageRow>
          ))}
        </ul>
      ) : (
        <p className="t-quiet">No drafts.</p>
      )}
    </div>
  )
}

export function TemplatesView() {
  const session = useSession()
  const { wiki, me, ask, pickPlace } = session
  useVaultVersion()
  const templates = wiki.templates()
  const canAdd = useCanEdit(`${TEMPLATES}/`)
  const create = async () => {
    const name = await ask('New template', 'Template name')
    if (!name?.trim()) return
    if (!wiki.vault.hasFolder(TEMPLATES)) await wiki.vault.createFolder('', TEMPLATES)
    go({ kind: 'page', path: await wiki.createPage(TEMPLATES, { title: name, by: me }) })
  }
  const use = async (template: string) => {
    const to = await pickPlace('New page from template', { action: 'Create' })
    if (to) await newPage(session, to, template)
  }
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Templates</h1>
        {canAdd ? (
          <div className="t-head-actions">
            <Button size="sm" variant="primary" icon="plus" onClick={() => void create()}>
              New template
            </Button>
          </div>
        ) : null}
      </header>
      <p className="t-quiet">
        New pages can start from these. {'{{title}}'}, {'{{date}}'} and {'{{author}}'} are filled in.
      </p>
      {templates.length ? (
        <ul className="w-list">
          {templates.map((n) => (
            <PageRow key={n.path} n={n}>
              <Button size="sm" onClick={() => void use(n.path)}>
                Use
              </Button>
            </PageRow>
          ))}
        </ul>
      ) : (
        <p className="t-quiet">No templates yet. Save any page as one from its menu.</p>
      )}
    </div>
  )
}

export function ArchiveView() {
  const session = useSession()
  const { wiki } = session
  useVaultVersion()
  const pages = wiki.archived()
  useCloud()
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Archive</h1>
      </header>
      <p className="t-quiet">Archived pages are out of the sidebar and search, and come back as they were.</p>
      {pages.length ? (
        <ul className="w-list">
          {pages.map((n) => (
            <PageRow key={n.path} n={n}>
              {session.cloud.canWrite(n.path) ? (
                <Button size="sm" onClick={() => attempt(session, wiki.unarchive(n.path), "Couldn't restore the page")}>
                  Restore
                </Button>
              ) : null}
            </PageRow>
          ))}
        </ul>
      ) : (
        <p className="t-quiet">Nothing is archived.</p>
      )}
    </div>
  )
}

export function TrashView() {
  const session = useSession()
  const { wiki } = session
  const items = useTrash()
  const [gone, setGone] = useState<string | null>(null)
  const item = items.find((t) => t.id === gone)
  const canChange = useCanEdit('.trash/')
  return (
    <div className="t-page">
      <header className="t-head">
        <h1>Trash</h1>
      </header>
      <p className="t-quiet">Deleted pages stay here for 30 days, with the pages inside them.</p>
      {items.length ? (
        <ul className="w-list">
          {items.map((t) => (
            <li key={t.id} className="w-list-row">
              <div className="t-row">
                <span className="t-row-title">{t.title}</span>
                <span className="t-quiet">{t.path.split('/')[0]}</span>
                {t.children ? <span className="t-quiet">{t.children === 1 ? '1 page inside' : `${t.children} pages inside`}</span> : null}
                <span className="t-quiet t-when">
                  {t.by}, {ago(Date.parse(t.at)).toLowerCase()}
                </span>
              </div>
              {canChange ? (
                <Button
                  size="sm"
                  onClick={() =>
                    attempt(
                      session,
                      wiki.restore(t.id).then((p) => go({ kind: 'page', path: p })),
                      "Couldn't restore the page",
                    )
                  }
                >
                  Restore
                </Button>
              ) : null}
              {canChange ? (
                <Button size="sm" variant="ghost" onClick={() => setGone(t.id)}>
                  Delete
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="t-quiet">The trash is empty.</p>
      )}
      <Confirm
        open={!!item}
        title={`Delete "${item?.title ?? ''}" for good?`}
        body="It can't come back after this."
        action="Delete"
        onResult={(ok) => {
          if (ok && item) attempt(session, wiki.deleteForever(item.id), "Couldn't delete the page")
          setGone(null)
        }}
      />
    </div>
  )
}
