import { fetchGoogleSheet, importFiles, type ImportResult, type InputFile, isSheetImport, LAYOUT_ROWS, type SheetLayout, writeImport } from '@hatch/import'
import { importedSiteConfig, readSiteConfig, writeSiteConfig } from '@hatch/publish'
import { useId, useRef, useState } from 'react'
import { SheetReader } from '../sheets/reader.ts'
import type { SheetInfo } from '../sheets/protocol.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Button, Dialog, Segmented } from './ui.tsx'

const SOURCE_NAME: Record<ImportResult['source'], string> = {
  notion: 'Notion export',
  evernote: 'Evernote notebook',
  html: 'HTML notes',
  markdown: 'Markdown files',
  docs: 'Docs site',
  sheet: 'Spreadsheet',
}

const LAYOUTS: { value: SheetLayout; label: string }[] = [
  { value: 'collection', label: 'Collection' },
  { value: 'table', label: 'One note' },
  { value: 'csv', label: 'CSV file' },
]
const LAYOUT_HELP: Record<SheetLayout, string> = {
  collection: 'Each row becomes a note, with the columns as its properties. Sort, filter and edit them like any collection.',
  table: 'Each sheet becomes one note that reads like the sheet: titles and notes as text, each table under its heading. Good for plans, schedules and short lists.',
  csv: 'Each sheet stays one .csv file and opens in a grid. Fast at any size, even a million rows.',
}

/** Only the layouts that stay fast at this size */
/** "3 sheets · 2,030 rows", or "2,000 rows" for one sheet */
const sheetCount = (s: SheetInfo) => {
  const rows = `${s.total.toLocaleString()} ${s.total === 1 ? 'row' : 'rows'}`
  return s.sheets > 1 ? `${s.sheets} sheets · ${rows}` : rows
}
const fits = (sheet: SheetInfo) => LAYOUTS.filter((l) => sheet.rows <= LAYOUT_ROWS[l.value])

/** "3 notes", "1 file", "2 notes, 4 files" */
const count = (notes: number, files: number) =>
  [notes || !files ? `${notes.toLocaleString()} ${notes === 1 ? 'note' : 'notes'}` : '', files ? `${files.toLocaleString()} ${files === 1 ? 'file' : 'files'}` : ''].filter(Boolean).join(', ')

const SOURCES = [
  { name: 'Notion', how: 'Settings → Export, Markdown & CSV. Pick the .zip.' },
  { name: 'Evernote', how: 'Export a notebook as .enex.' },
  { name: 'Apple Notes and OneNote', how: 'Export notes as HTML, then pick the files or a .zip of them.' },
  { name: 'Excel and Google Sheets', how: 'Pick .xlsx or .csv files, or paste a Google Sheets link below.' },
  { name: 'Mintlify, Fumadocs and Docusaurus', how: 'Pick a .zip of the docs folder. Pages, navigation, logo and colors come along.' },
  { name: 'Bear, Obsidian and others', how: 'Pick the Markdown files, or a .zip of the folder.' },
]

/** Bring notes in from other apps. Everything happens on this device. */
export function ImportDialog() {
  const store = useStore()
  const open = useAppState((s) => s.importOpen)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState<'read' | 'link' | 'layout' | 'import' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  /** A spreadsheet being read in its worker, and what it holds */
  const [sheet, setSheet] = useState<SheetInfo | null>(null)
  const reader = useRef<SheetReader | null>(null)
  const placed = useRef<Map<string, Uint8Array> | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const ids = { folder: useId(), help: useId(), summary: useId(), link: useId() }

  const reset = () => {
    reader.current?.close()
    reader.current = null
    placed.current = null
    setSheet(null)
    setResult(null)
    setError(null)
    setBusy(null)
    setFolder('')
    setLink('')
    setLinkError(null)
  }
  const close = () => {
    reset()
    store.set({ importOpen: false })
  }

  const read = async (list: FileList | File[]) => {
    const files = [...list]
    if (!files.length) return
    setError(null)
    setBusy('read')
    try {
      const inputs = await Promise.all(files.map(async (f) => ({ path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, data: new Uint8Array(await f.arrayBuffer()) })))
      if (isSheetImport(inputs.map((f) => f.path))) return await readSheets(inputs)
      const r = await importFiles(inputs)
      setResult(r)
      setFolder(r.source === 'notion' ? 'Notion' : r.source === 'docs' ? 'Docs' : r.source === 'evernote' ? (files.length === 1 ? files[0]!.name.replace(/\.enex$/i, '') : 'Evernote') : 'Imported')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setError(/zip/i.test(msg) ? 'That .zip could not be opened. Export again and pick the new file.' : `Those files could not be read. ${msg}`)
    } finally {
      setBusy(null)
    }
  }

  /** The import as the summary shows it, from what the worker read */
  const sheetResult = (info: SheetInfo): ImportResult => ({
    source: 'sheet',
    files: new Map(),
    notes: info.notes,
    attachments: info.attachments,
    warnings: info.warnings,
    place: async (dest) => (placed.current = await reader.current!.files(dest)),
  })

  /** Spreadsheets are read in a worker, so the page stays smooth however big they are */
  const readSheets = async (inputs: InputFile[], name?: string) => {
    reader.current?.close()
    reader.current = new SheetReader()
    const info = await reader.current.read(inputs, name)
    setSheet(info)
    setResult(sheetResult(info))
    setFolder(info.name)
  }

  /** A Google Sheet straight from its link: the device downloads it, Hatch never signs in to Google */
  const readLink = async () => {
    if (!link.trim()) return
    setError(null)
    setLinkError(null)
    setBusy('link')
    try {
      await readSheets([{ path: 'Google Sheet.xlsx', data: await fetchGoogleSheet(link) }], 'Google Sheet')
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const relayout = async (layout: SheetLayout) => {
    if (!reader.current || !sheet) return
    setSheet({ ...sheet, layout })
    setBusy('layout')
    try {
      const info = await reader.current.layout(layout)
      setSheet(info)
      setResult(sheetResult(info))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const run = async () => {
    const vault = store.state.vault
    if (!vault || !result) return
    setBusy('import')
    try {
      const dest = await writeImport(vault, folder.trim() || 'Imported', result)
      // A docs site brings its settings, unless this vault already has a site
      const config = importedSiteConfig(result, dest)
      if (config && !(await readSiteConfig(vault))) await writeSiteConfig(vault, config)
      // A collection opens on its table, a CSV file in its grid
      const written = [...(placed.current ?? result.files).keys()]
      const first =
        written.find((p) => p.endsWith('.base')) ??
        written.find((p) => p.endsWith('.csv') || p.endsWith('.tsv')) ??
        (written.includes('index.md') ? 'index.md' : written.filter((p) => p.endsWith('.md')).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0])
      close()
      // The imported note opens, which says it worked, so no toast
      if (first) store.open(`${dest}/${first}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onClose={close} title="Import notes" className="h-import" describedBy={ids.help}>
      <button type="button" className="h-icon-btn h-dialog-close" aria-label="Close" onClick={close}>
        <Icon name="x" size={14} />
      </button>
      {!result ? (
        <>
          <p className="h-settings-intro" id={ids.help}>
            Notes become Markdown files in a new folder. Links between them keep working and images come along. Nothing leaves this device.
          </p>
          <div
            className={`h-drop ${over ? 'over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              void read(e.dataTransfer.files)
            }}
          >
            <Icon name="open" size={20} />
            <p>
              <span className="h-drop-hint">Drop an export here</span>
            </p>
            {error && (
              <p className="h-form-error" role="alert">
                <Icon name="alert" size={14} /> {error}
              </p>
            )}
            <Button variant="primary" loading={busy === 'read'} disabled={busy === 'link'} onClick={() => input.current?.click()}>
              Choose files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept=".zip,.enex,.html,.htm,.md,.mdx,.markdown,.txt,.csv,.tsv,.xlsx,.xlsm,.xls,.ods,.numbers,.json,.png,.jpg,.jpeg,.gif,.webp,.svg,.pdf"
              onChange={(e) => e.target.files && void read(e.target.files)}
            />
          </div>
          <form
            className="h-field h-import-link"
            onSubmit={(e) => {
              e.preventDefault()
              void readLink()
            }}
          >
            <label htmlFor={ids.link}>Google Sheets link</label>
            <div>
              <input
                id={ids.link}
                className="h-input"
                type="url"
                inputMode="url"
                value={link}
                aria-invalid={linkError ? true : undefined}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/…"
                autoComplete="off"
                spellCheck={false}
              />
              <Button type="submit" loading={busy === 'link'} disabled={!link.trim() || busy === 'read'}>
                Open
              </Button>
            </div>
            {linkError && (
              <p className="h-form-error" role="alert">
                <Icon name="alert" size={14} /> {linkError}
              </p>
            )}
          </form>
          <ul className="h-import-sources">
            {SOURCES.map((s) => (
              <li key={s.name}>
                <strong>{s.name}</strong>
                <span>{s.how}</span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="h-notice h-import-summary" id={ids.summary} role="status">
            <p>
              <Icon name="checkCircle" size={16} />
              <span>
                <strong>{SOURCE_NAME[result.source]}</strong> · {sheet ? sheetCount(sheet) : count(result.notes, result.attachments)}
              </span>
            </p>
          </div>
          {result.warnings.map((w) => (
            <p key={w} className="h-plugin-review">
              <Icon name="alert" size={13} /> {w}
            </p>
          ))}
          {sheet && (
            <div className="h-field h-import-layout">
              {fits(sheet).length > 1 ? (
                <>
                  <span aria-hidden="true">Bring rows in as</span>
                  <Segmented label="Bring rows in as" value={sheet.layout} options={fits(sheet)} onChange={(l) => void relayout(l)} />
                </>
              ) : (
                <span>Comes in as a {LAYOUTS.find((l) => l.value === sheet.layout)!.label}</span>
              )}
              <p>{LAYOUT_HELP[sheet.layout]}</p>
            </div>
          )}
          <div className="h-field">
            <label htmlFor={ids.folder}>New folder name</label>
            <input id={ids.folder} className="h-input" value={folder} onChange={(e) => setFolder(e.target.value)} autoComplete="off" autoFocus />
          </div>
          <div className="h-confirm-actions">
            <button type="button" className="h-btn" onClick={reset} disabled={!!busy}>
              Back
            </button>
            <Button variant="primary" onClick={() => void run()} disabled={!(result.notes + result.attachments) || busy === 'layout'} loading={busy === 'import'}>
              Import {result.notes ? count(result.notes, 0) : count(0, result.attachments)}
            </Button>
          </div>
        </>
      )}
      {error && result && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </Dialog>
  )
}
