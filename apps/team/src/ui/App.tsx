import { Button, Dialog, IconButton } from '@hatch/app/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { HatchProvider, useMembers } from '@hatch/react'
import { personName, type TeamCloud } from '../cloud.ts'
import { SignIn } from './Account.tsx'
import { dayOf, type Team, threadOf } from '@hatch/team-model'
import { ChatView } from './ChatView.tsx'
import { DocView } from './DocView.tsx'
import { preloadEditor } from './Editor.tsx'
import { Home } from './Home.tsx'
import { ProjectView } from './ProjectView.tsx'
import { Search } from './Search.tsx'
import { Sidebar } from './Sidebar.tsx'
import { go, type Route, type Session, SessionContext, useRoute, useSession, useVaultVersion, useWhere } from './state.ts'
import { TaskView } from './TaskView.tsx'

// Who you are is remembered per workspace, and only while that name is still on the team
const meKey = (team: Team) => `team:me:${team.vault.name}`
const readMe = (team: Team) => {
  try {
    const name = localStorage.getItem(meKey(team))
    return name && team.info().members.includes(name) ? name : null
  } catch {
    return null
  }
}

export function App({
  team,
  folder,
  onPickFolder,
  refresh,
  scope,
  cloud,
}: {
  team: Team
  folder: string | null
  onPickFolder: (() => void) | null
  /** Read the disk again, in turn with the app's own reads */
  refresh(): Promise<unknown>
  /** Which workspace this is, so tabs of another one with the same name don't hear this one */
  scope: string
  /** The account and sync, when Team was built with a server */
  cloud: TeamCloud | null
}) {
  // Nobody is picked for you: the first visit asks, so nothing is posted or assigned under someone else's name
  const [picked, setMeState] = useState(() => readMe(team) ?? '')
  const signedIn = useSignedIn(cloud)
  // Signed in, you're your account: messages and tasks go out under its name
  const me = signedIn ? personName(signedIn) : picked
  const [searching, setSearching] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [menu, setMenu] = useState(false)
  const [asking, setAsking] = useState<{ title: string; label: string; value: string; done(v: string | null): void } | null>(null)
  const route = useRoute()
  useVaultPeople(team, cloud)
  // Going somewhere closes the phone's sidebar
  const where = useWhere()
  const [shownWhere, setShownWhere] = useState(where)
  if (shownWhere !== where) {
    setShownWhere(where)
    setMenu(false)
  }

  const setMe = useCallback(
    (name: string) => {
      setMeState(name)
      try {
        localStorage.setItem(meKey(team), name)
      } catch {}
    },
    [team],
  )
  const ask = useCallback(
    (title: string, label: string, initial = '') =>
      new Promise<string | null>((done) => {
        setAsking({ title, label, value: initial, done })
      }),
    [],
  )
  const session = useMemo<Session>(() => ({ team, me, setMe, folder, ask, cloud }), [team, me, setMe, folder, ask, cloud])
  // Typing and moves reach this device's other tabs as they happen; a tab that hears of a change reads the disk again
  const live = useMemo(() => ({ refresh }), [refresh])

  useEffect(preloadEditor, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The phone's sidebar closes on Escape, like a dialog
      if (e.key === 'Escape') setMenu(false)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearching(true)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const finish = (v: string | null) => {
    asking?.done(v)
    setAsking(null)
  }

  return (
    <HatchProvider vault={team.vault} team={team} me={me} live={live} scope={scope}>
      <SessionContext.Provider value={session}>
        <div className="t-app" data-menu={menu || undefined}>
          <a className="t-skip" href="#t-main">
            Skip to content
          </a>
          <Sidebar route={route} onSearch={() => setSearching(true)} onPickFolder={onPickFolder} onClose={() => setMenu(false)} />
          <div className="t-scrim" onClick={() => setMenu(false)} aria-hidden="true" />
          <main id="t-main" className="t-main" tabIndex={-1} inert={menu || undefined}>
            <div className="t-phone-bar">
              <IconButton icon="menu" label="Open sidebar" onClick={() => setMenu(true)} />
              <span className="t-phone-name">{team.info().name}</span>
            </div>
            <Screen route={route} />
          </main>
          <Search open={searching} onClose={() => setSearching(false)} />
          {/* Until sign-in is checked nobody is asked: the account may answer who you are */}
          <WhoAreYou open={!me && !asking && !signingIn && (!cloud || cloud.checked)} onPick={setMe} onSignIn={cloud ? () => setSigningIn(true) : null} />
          {cloud && signingIn ? <SignIn open cloud={cloud} onClose={() => setSigningIn(false)} /> : null}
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
                  Create
                </Button>
              </div>
            </form>
          </Dialog>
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
  }, [route.kind, (route as { path?: string }).path, (route as { channel?: string }).channel])
  switch (route.kind) {
    case 'home':
      return <Home />
    case 'project':
      return <ProjectView folder={route.folder} view={route.view} />
    case 'task':
      return <Follow path={route.path} render={(p) => <TaskView path={p} />} kind="task" />
    case 'doc':
      return <Follow path={route.path} render={(p) => <DocView path={p} />} kind="doc" />
    case 'chat':
      // One list per channel: how far one was scrolled back doesn't carry over to the next
      return <ChatView key={route.channel} channel={route.channel} thread={route.thread} />
    case 'open':
      return <Open path={route.path} />
  }
}

/**
 * A task or page address that names an old path (renamed since, maybe by
 * someone else) goes to where the note is now: the vault's move log.
 */
function Follow({ path, kind, render }: { path: string; kind: 'task' | 'doc'; render(path: string): React.ReactNode }) {
  const { team } = useSession()
  // Read again when the vault changes: opened from the saved index, a note renamed since is only found gone once the disk is checked
  useVaultVersion()
  const here = team.vault.has(path)
  useEffect(() => {
    if (here) return
    void team.follow(path).then((to) => to && to !== path && go({ kind, path: to }, true))
  }, [here, path, kind, team])
  return render(path)
}

/** Any note: a link from chat or a search result. Sends it to the screen for its kind */
function Open({ path }: { path: string }) {
  const { team } = useSession()
  useEffect(() => {
    void team.follow(path).then((p) => {
      const to = p ?? path
      const kind = team.kindOf(to)
      const d = dayOf(to)
      const t = threadOf(to)
      const project = team.projects().find((x) => x.path === to)
      if (kind === 'task') go({ kind: 'task', path: to }, true)
      else if (project) go({ kind: 'project', folder: project.folder, view: 'board' }, true)
      else if (d) go({ kind: 'chat', channel: d.channel }, true)
      else if (t) go({ kind: 'chat', channel: t.channel, thread: t.id }, true)
      else go({ kind: 'doc', path: to }, true)
    })
  }, [path, team])
  return <div className="t-page" />
}

/**
 * The first visit asks who you are. Pick a name from the team, or add yours
 * (it goes on the members list in Team.md). Agents post as themselves, so
 * they aren't offered. There's no closing it: posts and tasks need a name.
 */
function WhoAreYou({ open, onPick, onSignIn }: { open: boolean; onPick(name: string): void; onSignIn: (() => void) | null }) {
  const { team } = useSession()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const people = team.info().members.filter((m) => m.toLowerCase() !== 'agent')
  const join = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      onPick(await team.addMember(name))
      setName('')
    } catch {
      setError("Couldn't add your name to Team.md. Try again, or pick a name above.")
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
          <p>Messages and new tasks go out under this name. You can change it at the foot of the sidebar.</p>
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
            aria-describedby={error ? 't-who-error' : undefined}
            placeholder={people.length ? 'Or add your name' : 'Your name'}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {error ? (
            <p id="t-who-error" className="t-save-failed" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="h-dialog-actions">
          {onSignIn ? (
            <Button variant="ghost" className="t-form-switch" onClick={onSignIn}>
              Sign in instead
            </Button>
          ) : null}
          <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
            Join
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Who's signed in, kept current. Null without a server, before the check, or signed out */
function useSignedIn(cloud: TeamCloud | null) {
  useSyncExternalStore(cloud ? cloud.subscribe : noSub, cloud ? cloud.snapshot : zero, zero)
  return cloud?.user ?? null
}
const noSub = () => () => {}
const zero = () => 0

/**
 * A synced vault's people are the team: they're offered for tasks and @
 * mentions next to Team.md's list (agents, names added by hand).
 */
function useVaultPeople(team: Team, cloud: TeamCloud | null) {
  // Signing in or out, linking or unlinking: each changes the snapshot
  useSyncExternalStore(cloud ? cloud.subscribe : noSub, cloud ? cloud.snapshot : zero, zero)
  const vaultPeople = cloud?.team() ?? null
  const { members, reload } = useMembers(vaultPeople)
  // People join and leave the vault elsewhere: read the list again when Team comes back into view, and now and then
  useEffect(() => {
    if (!vaultPeople) return
    const again = () => document.visibilityState === 'visible' && reload()
    const timer = setInterval(again, 60_000)
    addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      removeEventListener('focus', again)
    }
  }, [vaultPeople, reload])
  const names = useMemo(() => (vaultPeople && members.length ? members.map(personName) : null), [vaultPeople, members])
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useLayoutEffect(() => {
    team.setPeople(names)
    redraw()
  }, [team, names])
}
