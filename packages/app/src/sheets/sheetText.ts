import type { Vault } from '@hatch/vault'

const exactly = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true })
const loosely = new TextDecoder('utf-8', { ignoreBOM: true })

/**
 * A spreadsheet's text from its bytes, its byte order mark kept, for the chat
 * (see `show_sheet` and `propose_sheet_edit`). `exact` is false when the file
 * isn't UTF-8: then the text has stand-ins for some letters, and writing it
 * back would lose them. Null when there is no such file.
 */
export async function sheetText(v: Vault, path: string): Promise<{ text: string; exact: boolean } | null> {
  if (!v.has(path)) return null
  const data = await v.readBinary(path).catch(() => null)
  if (!data) return null
  try {
    return { text: exactly.decode(data), exact: true }
  } catch {
    return { text: loosely.decode(data), exact: false }
  }
}
