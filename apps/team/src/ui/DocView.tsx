import { Button, TitleField } from '@hatch/app/ui'
import { useState } from 'react'
import { DOCS } from '@hatch/team-model'
import { HistoryButton } from './History.tsx'
import { MentionedIn } from './MentionedIn.tsx'
import { Editor } from './Editor.tsx'
import { Missing } from './ProjectView.tsx'
import { go, routeHref, useSession, useVaultVersion } from './state.ts'

export function DocView({ path }: { path: string }) {
  const { team } = useSession()
  useVaultVersion()
  const meta = team.vault.get(path)
  const name = meta?.name ?? ''
  const [title, setTitle] = useState(name)
  // Renamed here or elsewhere: show the new name
  const [shown, setShown] = useState(name)
  if (shown !== name) {
    setShown(name)
    setTitle(name)
  }
  if (!meta) return <Missing what="page" path={path} />

  // Parents: Docs/Guide/Setup.md sits under Docs/Guide.md
  const crumbs: { path: string; name: string }[] = []
  for (let f = meta.folder; f.startsWith(`${DOCS}/`); f = f.slice(0, f.lastIndexOf('/'))) {
    const parent = team.vault.get(`${f}.md`)
    if (parent) crumbs.unshift({ path: parent.path, name: parent.name })
  }
  const children = team.vault
    .allNotes()
    .filter((n) => n.folder === path.slice(0, -3))
    .sort((a, b) => a.name.localeCompare(b.name))

  const rename = async () => {
    if (!title.trim() || title.trim() === meta.name) return setTitle(meta.name)
    try {
      go({ kind: 'doc', path: await team.rename(path, title) }, true)
    } catch {
      // Not renamed (the note couldn't be saved or moved): the title goes back, the editor says why
      setTitle(meta.name)
    }
  }

  return (
    <article className="t-page">
      <div className="t-page-bar">
        <nav className="t-crumbs" aria-label="Breadcrumbs">
          <span>Docs</span>
          {crumbs.map((c) => (
            <span key={c.path} className="t-crumb">
              <span aria-hidden="true">/</span>
              <a href={routeHref({ kind: 'doc', path: c.path })}>{c.name}</a>
            </span>
          ))}
        </nav>
        <HistoryButton path={path} />
      </div>
      <TitleField value={title} onChange={setTitle} onCommit={() => void rename()} onCancel={() => setTitle(meta.name)} />
      <Editor path={path} placeholder="Write, or type / for blocks" />
      <section className="t-related" aria-labelledby="t-subpages">
        <div className="t-related-head">
          <h2 id="t-subpages">Pages inside</h2>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => void team.createDoc(path).then((p) => go({ kind: 'doc', path: p }))}>
            Add page
          </Button>
        </div>
        {children.length ? (
          <ul>
            {children.map((c) => (
              <li key={c.path}>
                <a className="t-row" href={routeHref({ kind: 'doc', path: c.path })}>
                  <span className="t-row-title">{c.name}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <MentionedIn path={path} />
    </article>
  )
}
