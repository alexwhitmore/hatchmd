import { Board } from '@hatch/registry/hatch/board'
import { Chat } from '@hatch/registry/hatch/chat'
import { Editor } from '@hatch/registry/hatch/editor'
import { Grid } from '@hatch/registry/hatch/grid'
import { HatchVault } from '@hatch/registry/hatch/hatch-vault'
import { VaultSearch } from '@hatch/registry/hatch/search'
import { useHatch, useVaultVersion } from '@hatch/react'
import { useEffect, useMemo, useState } from 'react'
import { RemoteVault } from './remoteVault.tsx'

const params = new URLSearchParams(location.search)
/** A name per tab, so two tabs side by side are two people (?as=Sam) */
const me = params.get('as') ?? 'Alex'
/** Only some parts, for recording a demo: ?show=board,chat */
const show = new Set((params.get('show') ?? 'search,board,chat,editor,grid').split(','))
/** Heading and line under it, for recording a demo: ?title=...&about=... */
const title = params.get('title') ?? 'Northwind'
const about = params.get('about') ?? 'shadcn components on a Hatch vault. Every card, message and page is a Markdown note.'
/** The full width of the window, not a centered column: ?wide=1 */
const wide = params.get('wide') === '1'
/** Rows in the grid's made-up file: ?rows=1000000 */
const rows = Math.min(Math.max(Number(params.get('rows')) || 100_000, 1), 2_000_000)

/** A folder on the computer, read over HTTP, instead of the browser's own vault: ?vault=/fs (the agent demo) */
const remote = params.get('vault')

export function App() {
  if (remote?.startsWith('/'))
    return (
      <RemoteVault base={remote} me={me}>
        <Workspace />
      </RemoteVault>
    )
  return (
    <HatchVault me={me}>
      <Workspace />
    </HatchVault>
  )
}

function Workspace() {
  const [picked, setPicked] = useState<string | null>(null)
  return (
    <main className={`mx-auto flex flex-col gap-6 p-4 sm:p-8 ${wide ? '' : 'max-w-6xl'}`}>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{about}</p>
        </div>
        {show.has('search') ? <VaultSearch className="w-full sm:w-80" onPick={setPicked} /> : null}
      </header>
      {picked ? <p className="text-sm text-muted-foreground">Opened {picked}</p> : null}
      {show.has('board') ? <Board project="Website" /> : null}
      <div className="grid gap-6 lg:grid-cols-2 empty:hidden">
        {show.has('chat') ? <Chat channel="general" className="h-[28rem]" /> : null}
        {show.has('editor') ? <NoteEditor path="Docs/Launch plan.md" /> : null}
      </div>
      {show.has('grid') ? <SalesGrid /> : null}
    </main>
  )
}

function SalesGrid() {
  const csv = useMemo(() => sales(rows), [])
  // On its own (?show=grid), the grid takes the rest of the screen
  return <Grid csv={csv} name="Sales" className={show.size === 1 ? 'h-[calc(100dvh-9rem)]' : 'h-[28rem]'} />
}

/** The editor on a note in the vault: reads it, and writes what you type back a moment later */
function NoteEditor({ path }: { path: string }) {
  const { vault } = useHatch()
  const version = useVaultVersion()
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    void vault.read(path).then(
      (t) => setText((now) => now ?? t),
      () => setText(''),
    )
  }, [vault, path, version])
  useEffect(() => {
    if (text === null) return
    const t = setTimeout(() => {
      void vault.read(path).then(async (disk) => {
        if (disk !== text) await vault.write(path, text)
      })
    }, 400)
    return () => clearTimeout(t)
  }, [vault, path, text])
  if (text === null) return <div className="h-[28rem] rounded-xl border" />
  return <Editor value={text} onChange={setText} className="h-[28rem] overflow-y-auto" />
}

/** Rows of made-up sales (100,000 unless ?rows= says), to show the grid doesn't care how long a file is */
function sales(count: number): string {
  const regions = ['North', 'South', 'East', 'West']
  const items = ['Desk', 'Chair', 'Lamp', 'Shelf', 'Rug', 'Mirror']
  const lines = ['Order,Date,Region,Item,Units,Price']
  for (let i = 1; i <= count; i++) {
    const d = new Date(2026, 0, 1 + (i % 330))
    lines.push(`${10000 + i},${d.toISOString().slice(0, 10)},${regions[i % 4]},${items[(i * 7) % 6]},${1 + ((i * 13) % 9)},${(19 + ((i * 37) % 400)).toFixed(2)}`)
  }
  return lines.join('\n')
}
