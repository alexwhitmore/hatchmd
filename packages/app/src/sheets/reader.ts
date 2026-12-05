import type { CsvShape, InputFile, SheetLayout } from '@hatch/import'
import { type GridView, type SheetAnswer, type SheetInfo, type SheetRequest, sheetSession } from './protocol.ts'

/** How much of a file goes to the worker at a time */
const PART = 4 * 1024 * 1024

/**
 * One spreadsheet import, read in a worker so the page stays smooth however
 * big the sheet. Where workers can't start, the same code runs on the page.
 */
export class SheetReader {
  private worker: Worker | null = null
  private local: ((req: SheetRequest) => Promise<SheetAnswer>) | null = null
  private next = 1
  /** Files still being sent, so a part can be taken again if the worker fails */
  private sending = new Map<number, Uint8Array>()
  private closed = false
  /** The file the worker keeps for `view`, to start again from if the worker fails */
  private kept: { data: Uint8Array; sep: string; skip: number } | null = null
  private waiting = new Map<number, { req: SheetRequest; resolve(a: SheetAnswer): void; reject(e: Error): void }>()

  constructor() {
    try {
      this.worker = new Worker(new URL('./sheetWorker.ts', import.meta.url), { type: 'module', name: 'sheets' })
      this.worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; answer?: SheetAnswer; error?: string }>) => {
        const w = this.waiting.get(e.data.id)
        this.waiting.delete(e.data.id)
        if (e.data.ok) w?.resolve(e.data.answer!)
        else w?.reject(new Error(e.data.error))
      }
      this.worker.onerror = () => this.fallBack()
    } catch {
      this.local = sheetSession()
    }
  }

  /** The worker failed to start (a strict page or an old browser): finish on the page, from the same requests */
  private fallBack() {
    this.worker?.terminate()
    this.worker = null
    const run = (this.local ??= sheetSession())
    const waiting = [...this.waiting.values()]
    this.waiting.clear()
    // Parts moved to the dead worker are taken again from the page's own copy
    for (const w of waiting)
      if (w.req.kind === 'part' && !w.req.bytes.byteLength) {
        const whole = this.sending.get(w.req.ref)
        if (whole) w.req = { ...w.req, bytes: whole.subarray(w.req.at, w.req.at + PART) }
      }
    const kept = this.kept
    let ready: Promise<unknown> = Promise.resolve()
    if (kept) {
      const ref = this.next++
      ready = run({ kind: 'part', ref, total: kept.data.length, at: 0, bytes: kept.data }).then(() => run({ kind: 'rows', ref, sep: kept.sep, skip: kept.skip }))
    }
    // In order, so a read comes before the layout that follows it
    void waiting.reduce(
      (done, w) => done.then(() => run(w.req).then(w.resolve, w.reject)),
      ready.then(() => {}),
    )
  }

  private call(req: SheetRequest, transfer: Transferable[] = []): Promise<SheetAnswer> {
    // A closed reader's work is dropped, never finished on the page: its answer would land on a newer import
    if (this.closed) return new Promise(() => {})
    if (!this.worker) return (this.local ??= sheetSession())(req)
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { req, resolve, reject })
      this.worker!.postMessage({ id, req }, transfer)
    })
  }

  /**
   * Hand a file to the worker a few megabytes at a time. Copying a big file in
   * one go holds the page for a frame or more (about 50 ms for 75 MB); in
   * parts, the copying is spread across frames. Each part is a copy, moved to
   * the worker, so the page keeps the file.
   */
  private async send(data: Uint8Array): Promise<number> {
    const ref = this.next++
    if (!this.worker) {
      await this.call({ kind: 'part', ref, total: data.length, at: 0, bytes: data })
      return ref
    }
    this.sending.set(ref, data)
    const sent: Promise<SheetAnswer>[] = []
    for (let at = 0; at < data.length || at === 0; at += PART) {
      if (at)
        await new Promise<void>((r) => {
          setTimeout(r)
        })
      if (this.closed) break
      const bytes = data.slice(at, at + PART)
      sent.push(this.call({ kind: 'part', ref, total: data.length, at, bytes }, [bytes.buffer]))
    }
    await Promise.all(sent).finally(() => this.sending.delete(ref))
    return ref
  }

  async read(files: InputFile[], name?: string): Promise<SheetInfo> {
    const sent = []
    for (const f of files) sent.push({ path: f.path, ref: await this.send(f.data) })
    return (await this.call({ kind: 'read', files: sent, ...(name ? { name } : {}) })).info!
  }

  async layout(layout: SheetLayout): Promise<SheetInfo> {
    return (await this.call({ kind: 'layout', layout })).info!
  }

  async files(folder: string): Promise<Map<string, Uint8Array>> {
    return new Map((await this.call({ kind: 'place', folder })).files)
  }

  /** Where every row of a CSV or TSV file starts, for the grid view (see grid.ts) */
  async rows(data: Uint8Array, sep: string, skip: number): Promise<Uint32Array> {
    const { starts } = await this.call({ kind: 'rows', ref: await this.send(data), sep, skip })
    this.kept = { data, sep, skip }
    return starts!
  }

  /** The rows to show, in order, or null for all of them as they are. After `rows`, whose file the worker keeps */
  async view(v: GridView): Promise<Uint32Array | null> {
    return (await this.call({ kind: 'view', ...v })).rows ?? null
  }

  /**
   * Rows changed on the page, after `rows`. The worker changes its copy the
   * same way, and so does the one kept to start again from
   */
  async edit(rows: [number, string][], data: Uint8Array): Promise<void> {
    if (this.kept) this.kept = { ...this.kept, data }
    await this.call({ kind: 'edit', rows })
  }

  /** Rows or columns added or taken out of the file the worker keeps (after `rows`): its new bytes and row starts */
  async reshape(op: CsvShape): Promise<{ data: Uint8Array; starts: Uint32Array }> {
    const a = await this.call({ kind: 'reshape', op })
    if (this.kept) this.kept = { ...this.kept, data: a.data! }
    return { data: a.data!, starts: a.starts! }
  }

  close() {
    this.closed = true
    this.worker?.terminate()
    this.worker = null
    this.waiting.clear()
  }
}
