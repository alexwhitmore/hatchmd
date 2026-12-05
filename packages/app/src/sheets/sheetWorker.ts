import { type SheetAnswer, type SheetRequest, sheetSession } from './protocol.ts'

/**
 * Reads, sorts and filters spreadsheets off the page's thread, so a million-row workbook never
 * freezes the app. The sheets stay here: the page gets counts and warnings,
 * and the files only once, when it imports them (moved, not copied).
 */
type Reply = { id: number; ok: true; answer: SheetAnswer } | { id: number; ok: false; error: string }
const scope = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; req: SheetRequest }>) => void) | null; postMessage(m: Reply, transfer?: Transferable[]): void }
const run = sheetSession()

scope.onmessage = (e) => {
  const { id, req } = e.data
  run(req).then(
    (answer) =>
      scope.postMessage({ id, ok: true, answer }, [
        ...(answer.files?.map(([, d]) => d.buffer as ArrayBuffer) ?? []),
        ...(answer.starts ? [answer.starts.buffer as ArrayBuffer] : []),
        ...(answer.rows ? [answer.rows.buffer as ArrayBuffer] : []),
        ...(answer.data ? [answer.data.buffer as ArrayBuffer] : []),
      ]),
    (err: unknown) => scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) }),
  )
}
