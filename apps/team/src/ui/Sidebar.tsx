import { Icon, IconButton, Keys, Menu } from '@hatch/app/ui'
import { useState } from 'react'
import type { DocNode } from '@hatch/team-model'
import { AccountRow } from './Account.tsx'
import { go, isMac, type Route, routeHref, useSession, useVaultVersion } from './state.ts'

export function Sidebar({ route, onSearch, onPickFolder, onClose }: { route: Route; onSearch(): void; onPickFolder: (() => void) | null; onClose(): void }) {
  const { team, me, ask, cloud } = useSession()
  useVaultVersion()
  const info = team.info()
  const projects = team.projects()
  const channels = team.channels()
  const docs = team.docs()
  // A channel stays current with one of its threads open; a board, in either view
  const here = (r: Route) => routeHref(r.kind === 'chat' ? { ...r, thread: undefined } : r).split('?')[0]
  const current = (r: Route) => here(r) === here(route)

  const newProject = async () => {
    const name = await ask('New project', 'Project name')
    if (name?.trim()) go({ kind: 'project', folder: (await team.createProject(name, me)).folder, view: 'board' })
  }
  const newChannel = async () => {
    const name = await ask('New channel', 'Channel name')
    if (name?.trim()) go({ kind: 'chat', channel: await team.createChannel(name) })
  }
  const newDoc = async () => go({ kind: 'doc', path: await team.createDoc(null) })

  const [shut, setShut] = useState<Record<string, boolean>>({})
  const toggle = (id: string) => setShut((c) => ({ ...c, [id]: !c[id] }))
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [workspace, setWorkspace] = useState<HTMLElement | null>(null)
  const addItems = [
    { label: 'New project', icon: 'board' as const, onSelect: () => void newProject() },
    { label: 'New page', icon: 'file' as const, onSelect: () => void newDoc() },
    { label: 'New channel', icon: 'hash' as const, onSelect: () => void newChannel() },
  ]

  return (
    <nav className="t-sidebar" aria-label="Workspace">
      {/* The notes app's sidebar top: the workspace's name (press it for the workspace's menu), and New */}
      <div className="h-sidebar-top">
        <button
          type="button"
          className="h-vault"
          aria-haspopup="menu"
          aria-expanded={!!workspace}
          aria-label={`${info.name}, workspace menu`}
          onClick={(e) => setWorkspace(workspace ? null : e.currentTarget)}
        >
          <span className="h-vault-name">{info.name}</span>
          <Icon name="chevronDown" size={12} />
        </button>
        {workspace ? (
          <Menu
            anchor={workspace}
            label="Workspace"
            items={[...(onPickFolder ? [{ label: 'Open a folder', icon: 'folderOpen' as const, onSelect: onPickFolder }, 'separator' as const] : []), ...addItems]}
            onClose={() => setWorkspace(null)}
          />
        ) : null}
        <IconButton icon="plus" label="New" tooltip="New project, page or channel" aria-haspopup="menu" aria-expanded={!!adding} onClick={(e) => setAdding(adding ? null : e.currentTarget)} />
        {adding ? <Menu anchor={adding} label="New" items={addItems} onClose={() => setAdding(null)} /> : null}
        <span className="t-phone-only">
          <IconButton icon="x" label="Close sidebar" onClick={onClose} />
        </span>
      </div>
      <button type="button" className="h-search-btn" onClick={onSearch} aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}>
        <Icon name="search" size={14} />
        <span>Search</span>
        <Keys hotkey="Mod-k" isMac={isMac} />
      </button>

      <div className="t-scroll">
        <Section id="projects" title="Projects" shut={shut.projects} onToggle={toggle} onAdd={() => void newProject()} addLabel="New project">
          {projects.map((p) => (
            <NavLink
              key={p.folder}
              icon="board"
              label={p.name}
              hint={String(team.tasks(p.folder).filter((t) => !/^(done|canceled)$/i.test(t.status)).length)}
              to={{ kind: 'project', folder: p.folder, view: 'board' }}
              current={current({ kind: 'project', folder: p.folder, view: 'board' })}
            />
          ))}
        </Section>
        <Section id="docs" title="Docs" shut={shut.docs} onToggle={toggle} onAdd={() => void newDoc()} addLabel="New page">
          <DocTree nodes={docs} route={route} depth={0} />
        </Section>
        <Section id="channels" title="Channels" shut={shut.channels} onToggle={toggle} onAdd={() => void newChannel()} addLabel="New channel">
          {channels.map((c) => (
            <NavLink key={c} icon="hash" label={c} to={{ kind: 'chat', channel: c }} current={current({ kind: 'chat', channel: c })} />
          ))}
        </Section>
      </div>

      <div className="t-sidebar-foot">
        {/* Signed in, your account is who you are; until then you pick a name, and can sign in below it */}
        {cloud?.user ? null : <Who />}
        {cloud ? <AccountRow cloud={cloud} /> : null}
      </div>
    </nav>
  )
}

/** A list in the sidebar, under a heading that folds it, as Favorites and Recents do in the notes app */
function Section({
  id,
  title,
  shut,
  onToggle,
  onAdd,
  addLabel,
  children,
}: {
  id: string
  title: string
  shut?: boolean
  onToggle(id: string): void
  onAdd(): void
  addLabel: string
  children: React.ReactNode
}) {
  return (
    <section className="h-side-list" aria-label={title}>
      <div className="t-side-head">
        <h2 className="t-side-title">
          <button type="button" className="h-side-head" aria-expanded={!shut} onClick={() => onToggle(id)}>
            <Icon name="chevron" size={12} className={`h-chevron ${shut ? '' : 'open'}`} />
            {title}
          </button>
        </h2>
        <IconButton icon="plus" label={addLabel} size="sm" onClick={onAdd} />
      </div>
      {shut ? null : <ul>{children}</ul>}
    </section>
  )
}

/** A row like the notes app's file tree: the open one filled, the hovered one lighter, a gap between them */
function NavLink({ icon, label, hint, to, current, depth = 0 }: { icon: 'board' | 'hash' | 'file'; label: string; hint?: string; to: Route; current: boolean; depth?: number }) {
  return (
    <li>
      <a className="h-tree-row" href={routeHref(to)} aria-current={current ? 'page' : undefined} style={{ paddingLeft: 8 + depth * 16 }}>
        <span className="h-tree-icon" aria-hidden>
          <Icon name={icon} size={16} />
        </span>
        <span className="h-tree-label">{label}</span>
        {hint && hint !== '0' ? <span className="h-side-count">{hint}</span> : null}
      </a>
    </li>
  )
}

function DocTree({ nodes, route, depth }: { nodes: DocNode[]; route: Route; depth: number }) {
  return nodes.map((n) => <DocItem key={n.path} node={n} route={route} depth={depth} />)
}

function DocItem({ node, route, depth }: { node: DocNode; route: Route; depth: number }) {
  return (
    <>
      <NavLink icon="file" label={node.title} to={{ kind: 'doc', path: node.path }} current={route.kind === 'doc' && route.path === node.path} depth={depth} />
      {node.children.length ? <DocTree nodes={node.children} route={route} depth={depth + 1} /> : null}
    </>
  )
}

/** Who you are here, at the foot like the notes app's account row: press it to switch */
function Who() {
  const { team, me, setMe, folder } = useSession()
  const [at, setAt] = useState<HTMLElement | null>(null)
  const where = folder ? `Folder: ${folder}` : 'Saved in this browser'
  return (
    <>
      <button
        type="button"
        className="h-row t-me"
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`You are ${me || 'nobody yet'}. ${where}. Change who you are`}
        onClick={(e) => setAt(at ? null : e.currentTarget)}
      >
        <Icon name="user" size={16} />
        <span className="t-me-text">
          <span className="t-me-name">{me || 'Choose who you are'}</span>
          <span className="t-where">{where}</span>
        </span>
        <Icon name="chevronDown" size={14} />
      </button>
      {at ? (
        <Menu anchor={at} label="Who you are" items={team.info().members.map((m) => ({ label: m, icon: m === me ? 'check' : undefined, onSelect: () => setMe(m) }))} onClose={() => setAt(null)} />
      ) : null}
    </>
  )
}
