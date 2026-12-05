import type { Store } from './store.ts'

/** Hand a file to the person: a save dialog on desktop, a download in a browser */
export async function saveFile(store: Store, name: string, data: Uint8Array, type: string): Promise<boolean> {
  if (store.platform.saveFile) return store.platform.saveFile(name, data, type)
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
