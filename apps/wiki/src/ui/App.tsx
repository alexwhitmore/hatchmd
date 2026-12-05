import { Button, Dialog, IconButton } from '@hatch/app/ui'
import { HatchProvider } from '@hatch/react'
import { type Wiki, WIKI_NOTE } from '@hatch/wiki-model'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CollectionView } from './CollectionView.tsx'
import { preloadEditor } from './Editor.tsx'
import { Home } from './Home.tsx'
import { ArchiveView, DraftsView, TemplatesView, TrashView } from './Lists.tsx'
import { InboxView } from './Inbox.tsx'
import { PageView } from './PageView.tsx'
import { PlacePicker } from './PlacePicker.tsx'
import { SearchView } from './SearchView.tsx'
import { Sidebar } from './Sidebar.tsx'
import type { VersionHistory } from '@hatch/app/ui'
import type { WikiCloud } from '../cloud.ts'
import { WikiSite } from '../site.ts'
import { TeamView } from './Team.tsx'
import { go, type Route, type Session, SessionContext, useRoute, useSession, useVaultVersion, useWhere } from './state.ts'

// Who you are is remembered per wiki, and only while that name is still on it
const meKey = (wiki: Wiki) => `wiki:me:${wiki.vault.name}`
const readMe = (wiki: Wiki) => {
  try {
    const name = localStorage.getItem(meKey(wiki))
    return name && wiki.info().members.includes(name) ? name : null
  } catch {
    return null
  }
}

interface Asking {
  title: string
  label: string
  value: string
  action: string
  done(v: string | null): void
}
interface Picking {
  title: string
  not?: string
  action: string
  done(v: string | null): void
}

export function App({
  wiki,
  history,
  folder,
  onPickFolder,
  refresh,
  scope,
  cloud,
}: {
  wiki: Wiki
  history: VersionHistory
  folder: string | null
  onPickFolder: (() => void) | null
  refresh(): Promise<unknown>
  scope: string
  cloud: WikiCloud
}) {
  // Nobody is picked for you: the first visit asks, so nothing is written under someone else's name
  const [picked, setMeState] = useState(() => readMe(wiki) ?? '')
  // Signed in, you are your account: pages and comments go under its name
  const user = useSyncExternalStore(cloud.subscribe, () => cloud.snapshot().user)
  const checking = useSyncExternalStore(cloud.subscribe, () => cloud.snapshot().checking)
  const me = user?.name || picked
  // Joining a shared wiki puts your name on its members, as "Who are you?" does, so others can @mention you.
  // A wiki only on this device is left as it is
  const linked = useSyncExternalStore(cloud.subscribe, () => cloud.snapshot().sync.remote?.id ?? null)
  const canJoin = useSyncExternalStore(cloud.subscribe, () => cloud.canWrite(WIKI_NOTE))
  useEffect(() => {
    // Only to a Wiki.md that's here: one missing (the server's not read in yet) is never written from nothing
    if (linked && canJoin && user?.name && wiki.vault.get(WIKI_NOTE) && !wiki.info().members.includes(user.name)) void wiki.addMember(user.name).catch(() => {})
  }, [linked, canJoin, user?.name, wiki])
  const [menu, setMenu] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [picking, setPicking] = useState<Picking | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const route = useRoute()
  // Going somewhere closes the phone's sidebar
  const where = useWhere()
  const [shownWhere, setShownWhere] = useState(where)
  if (shownWhere !== where) {
    setShownWhere(where)
    setMenu(false)
    setProblem(null)
  }

  const setMe = useCallback(
    (name: string) => {
      setMeState(name)
      try {
        localStorage.setItem(meKey(wiki), name)
      } catch {}
    },
    [wiki],
  )
  const ask = useCallback(
    (title: string, label: string, o: { initial?: string; action?: string } = {}) =>
      new Promise<string | null>((done) => {
        setAsking({ title, label, value: o.initial ?? '', action: o.action ?? 'Create', done })
      }),
    [],
  )
  const pickPlace = useCallback(
    (title: string, o: { not?: string; action?: string } = {}) =>
      new Promise<string | null>((done) => {
        setPicking({ title, not: o.not, action: o.action ?? 'Move', done })
      }),
    [],
  )
  const fail = useCallback((e: unknown, what: string) => {
    const why = e instanceof Error && e.message ? ` ${e.message.replace(/\.?$/, '.')}` : ''
    setProblem(`${what}.${why}`)
  }, [])
  const site = useMemo(() => new WikiSite(wiki, cloud), [wiki, cloud])
  // Public pages that change go to the site, from the account that put it on the web
  useEffect(() => site.watch(), [site])
  const session = useMemo<Session>(() => ({ wiki, history, me, setMe, folder, ask, pickPlace, fail, cloud, site }), [wiki, history, me, setMe, folder, ask, pickPlace, fail, cloud, site])
  const live = useMemo(() => ({ refresh }), [refresh])

  useEffect(preloadEditor, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        go({ kind: 'search', q: '' })
        // The search page's field takes the keys, also when it's open already
        requestAnimationFrame(() => document.getElementById('w-search-field')?.focus())
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const finish = (v: string | null) => {
    asking?.done(v)
    setAsking(null)
  }
  const placed = (v: string | null) => {
    picking?.done(v)
    setPicking(null)
  }

  return (
    <HatchProvider vault={wiki.vault} me={me} live={live} scope={scope}>
      <SessionContext.Provider value={session}>
        <div className="t-app" data-menu={menu || undefined}>
          <a className="t-skip" href="#t-main">
            Skip to content
          </a>
          <Sidebar route={route} onPickFolder={onPickFolder} onClose={() => setMenu(false)} />
          <div className="t-scrim" onClick={() => setMenu(false)} aria-hidden="true" />
          <main id="t-main" className="t-main" tabIndex={-1} inert={menu || undefined}>
            <div className="t-phone-bar">
              <IconButton icon="menu" label="Open sidebar" onClick={() => setMenu(true)} />
              <span className="t-phone-name">{wiki.info().name}</span>
            </div>
            {problem ? (
              <p className="t-save-failed w-problem" role="alert">
                {problem}
              </p>
            ) : null}
            <Screen route={route} />
          </main>
          <WhoAreYou open={!me && !asking && !checking && route.kind !== 'team'} onPick={setMe} />
          <Dialog open={!!asking} onClose={() => finish(null)} title={asking?.title ?? ''}>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                finish(asking?.value.trim() || null)
              }}
            >
              <div className="h-dialog-body">
                <input
                  className="h-input"
                  aria-label={asking?.label}
                  placeholder={asking?.label}
                  autoFocus
                  value={asking?.value ?? ''}
                  onChange={(e) => setAsking((a) => a && { ...a, value: e.target.value })}
                />
              </div>
              <div className="h-dialog-actions">
                <Button onClick={() => finish(null)}>Cancel</Button>
                <Button type="submit" variant="primary" disabled={!asking?.value.trim()}>
                  {asking?.action ?? 'Create'}
                </Button>
              </div>
            </form>
          </Dialog>
          <PlacePicker open={!!picking} title={picking?.title ?? ''} not={picking?.not} action={picking?.action ?? 'Move'} onDone={placed} />
        </div>
      </SessionContext.Provider>
    </HatchProvider>
  )
}

function Screen({ route }: { route: Route }) {
  const main = useRef<HTMLElement | null>(null)
  useEffect(() => {
    main.current ??= document.getElementById('t-main')
    main.current?.scrollTo(0, 0)
  }, [route.kind, (route as { path?: string }).path, (route as { folder?: string }).folder])
  switch (route.kind) {
    case 'home':
      return <Home />
    case 'collection':
      return <CollectionView key={route.folder} folder={route.folder} />
    case 'page':
      return <Follow path={route.path} thread={route.thread} />
    case 'search':
      return <SearchView route={route} />
    case 'drafts':
      return <DraftsView />
    case 'templates':
      return <TemplatesView />
    case 'archive':
      return <ArchiveView />
    case 'trash':
      return <TrashView />
    case 'team':
      return <TeamView />
    case 'inbox':
      return <InboxView />
  }
}

/** A page address that names an old path (renamed since, maybe by someone else) goes to where the page is now */
function Follow({ path, thread }: { path: string; thread?: string }) {
  const { wiki } = useSession()
  useVaultVersion()
  const here = wiki.vault.has(path)
  useEffect(() => {
    if (here) return
    void wiki.notes.follow(path).then((to) => to && to !== path && go({ kind: 'page', path: to }, true))
  }, [here, path, wiki])
  return <PageView key={path} path={path} thread={thread} />
}

/**
 * The first visit asks who you are. Pick a name, or add yours (it goes on the
 * members list in Wiki.md). Agents write as themselves, so they aren't offered.
 */
function WhoAreYou({ open, onPick }: { open: boolean; onPick(name: string): void }) {
  const { wiki, cloud } = useSession()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const people = wiki.info().members.filter((m) => m.toLowerCase() !== 'agent')
  const join = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      onPick(await wiki.addMember(name))
      setName('')
    } catch {
      setError("Couldn't add your name to Wiki.md. Try again, or pick a name above.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onClose={() => {}} title="Who are you?">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void join()
        }}
      >
        <div className="h-dialog-body">
          <p>New pages and edits go under this name. You can change it at the foot of the sidebar.</p>
          {people.length ? (
            <div className="t-who">
              {people.map((m) => (
                <Button key={m} onClick={() => onPick(m)}>
                  {m}
                </Button>
              ))}
            </div>
          ) : null}
          <input
            className="h-input"
            aria-label="Your name"
            aria-invalid={!!error || undefined}
            aria-describedby={error ? 'w-who-error' : undefined}
            placeholder={people.length ? 'Or add your name' : 'Your name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {error ? (
            <p id="w-who-error" className="t-save-failed" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="h-dialog-actions">
          {cloud.account ? <Button onClick={() => go({ kind: 'team' })}>Sign in instead</Button> : null}
          <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
            Join
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
