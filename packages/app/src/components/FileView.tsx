import { isImagePath } from '@hatch/vault'
import { useCallback, useEffect, useRef, useState } from 'react'
import { saveFile } from '../saveFile.ts'
import { useAppState, useStore } from '../store.ts'
import type { Grid } from '../sheets/grid.ts'
import { csvGridCode, Later } from '../deferred.ts'
import { Button } from './ui.tsx'
import { isView } from '../views.ts'

/** Files the app can show itself. Everything else gets a way to open it elsewhere. */
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
}

const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase()
const isPdf = (data: Uint8Array) => data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46 // %PDF

/** Is this a file to preview, rather than a note, canvas, collection or board? */
export function isFilePath(path: string | null | undefined): boolean {
  return !!path && !isView(path) && /\.[a-z0-9]+$/i.test(path) && !/\.(md|canvas|base)$/i.test(path)
}

function size(n: number) {
  return n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
}

/**
 * An attachment opened on its own: a resume, a scan, a photo. PDFs and
 * images show here. Anything else, or a PDF this device can't draw, offers a
 * copy to open in another app.
 */
export function FileView({ path }: { path: string }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)!
  const os = store.platform.os
  const [file, setFile] = useState<{ data: Uint8Array; url: string | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const [grid, setGrid] = useState<Grid | null>(null)
  const [version, setVersion] = useState(0)
  // A table edited in its grid: the newest bytes, saved one write at a time and only the newest waits
  const latest = useRef<Uint8Array | null>(null)
  const [edited, setEdited] = useState<{ path: string; size: number } | null>(null)
  const saving = useRef<{ running: boolean; next: { path: string; data: Uint8Array } | null; ours: number }>({ running: false, next: null, ours: 0 })
  const name = path.slice(path.lastIndexOf('/') + 1)
  const kind = ext(path)
  const type = TYPES[kind] ?? 'application/octet-stream'
  const table = kind === 'csv' || kind === 'tsv'
  // A table's size from the last time it was read, so the line above it is whole from the first frame instead of growing as the rows are found
  const countKey = `csvRows:${path}`
  const fileSize = file ? (edited?.path === path ? edited.size : file.data.length) : 0
  const remembered = table && file ? store.platform.settings.get<{ size: number; rows: number; cols: number } | null>(countKey, null) : null
  const known = remembered?.size === fileSize ? remembered : null
  const cols = grid?.widths.length ?? known?.cols
  const rows = grid?.done ? grid.count : known?.rows
  useEffect(() => {
    if (!grid?.done || !table) return
    const was = store.platform.settings.get<{ size: number; rows: number; cols: number } | null>(countKey, null)
    if (was?.size !== fileSize || was.rows !== grid.count || was.cols !== grid.widths.length) store.platform.settings.set(countKey, { size: fileSize, rows: grid.count, cols: grid.widths.length })
  }, [grid, table, countKey, fileSize, store])

  useEffect(() => {
    let url: string | null = null
    let live = true
    const shown = (data: Uint8Array) => {
      if (!live) return
      // Only a real PDF goes in the viewer (Android's web view has none), and images go in an <img>, which never runs scripts
      const show = (kind === 'pdf' && isPdf(data) && os !== 'android') || isImagePath(path)
      url = show ? URL.createObjectURL(new Blob([data as BlobPart], { type })) : null
      latest.current = null
      setFile({ data, url })
    }
    vault.readBinary(path).then(shown, () => live && setFailed(true))
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [vault, path, kind, type, os, version])

  // Changed by something else (sync, another app): shown again, so an edit never writes over it with an old copy
  useEffect(
    () =>
      vault.on((e) => {
        const mine = (e.type === 'changed' && e.path === path) || (e.type === 'reindexed' && e.changed.includes(path))
        if (!mine) return
        if (e.type === 'changed' && saving.current.ours > 0) saving.current.ours--
        else setVersion((v) => v + 1)
      }),
    [vault, path],
  )
  const onChange = useCallback(
    (data: Uint8Array) => {
      latest.current = data
      setEdited({ path, size: data.length })
      const s = saving.current
      s.next = { path, data }
      if (s.running) return
      s.running = true
      void (async () => {
        try {
          while (s.next) {
            const next = s.next
            s.next = null
            s.ours++
            await vault.writeBinary(next.path, next.data).catch((e: unknown) => {
              s.ours--
              // Kept, so the next edit tries again with the newest bytes
              s.next ??= next
              throw e
            })
          }
        } catch (e) {
          store.notify(`${name} couldn’t be saved. ${e instanceof Error ? e.message : ''}`.trim(), 'error')
        } finally {
          s.running = false
        }
      })()
    },
    [vault, path, name, store],
  )
  const current = () => latest.current ?? file?.data
  const save = () => file && void saveFile(store, name, current()!, type).then((ok) => ok && store.platform.saveFile && store.notify(`Saved ${name}`))

  if (failed)
    return (
      <div className="h-notfound" role="alert">
        <h1>This file can’t be opened</h1>
        <p>
          <span className="h-notfound-path">{name}</span> couldn’t be read. It may have been moved or deleted.
        </p>
      </div>
    )
  if (!file) return <div className="h-file" />

  return (
    <div className="h-file">
      {/* The page's heading for screen readers. A file that can't be shown has a visible one below */}
      {file.url && <h1 className="sr-only">{name}</h1>}
      <div className="h-file-bar">
        <span className="h-file-meta">
          {/* The row count comes last: it arrives once the whole file is read, and nothing moves when it does */}
          {kind.toUpperCase()} · {size(fileSize)}
          {cols !== undefined && ` · ${cols} ${cols === 1 ? 'column' : 'columns'}`}
          {rows !== undefined && ` · ${rows.toLocaleString()} ${rows === 1 ? 'row' : 'rows'}`}
        </span>
        <Button size="sm" icon="open" onClick={save}>
          {store.platform.saveFile ? 'Save a copy' : 'Download'}
        </Button>
      </div>
      {table ? (
        <>
          <h1 className="sr-only">{name}</h1>
          <Later code={csvGridCode} draw={(m) => <m.CsvGrid data={file.data} tab={kind === 'tsv'} name={name} path={path} rows={known?.rows} onReady={setGrid} onChange={onChange} />} />
        </>
      ) : file.url && kind === 'pdf' ? (
        <iframe className="h-file-frame" src={file.url} title={name} />
      ) : file.url ? (
        <div className="h-file-image">
          <img src={file.url} alt={name} />
        </div>
      ) : (
        <div className="h-notfound">
          <h1>{name}</h1>
          <p>Hatch can’t show this kind of file here. {store.platform.saveFile ? 'Save a copy' : 'Download it'} to open it in another app.</p>
        </div>
      )}
    </div>
  )
}
