import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveFile } from './saveFile.ts'
import type { Store } from './store.ts'

type Save = (name: string, data: Uint8Array, type: string) => Promise<boolean>
const storeWith = (save?: Save) => ({ platform: save ? { saveFile: save } : {} }) as unknown as Store

/** A page that records the links made and pressed on it */
function page() {
  const links: { href: string; download: string; clicked: boolean; attached: boolean }[] = []
  vi.stubGlobal('document', {
    createElement: () => {
      const a = { href: '', download: '', clicked: false, attached: false, click: () => void (a.clicked = a.attached), remove: () => void (a.attached = false) }
      links.push(a)
      return a
    },
    body: { append: (a: { attached: boolean }) => void (a.attached = true) },
  })
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:site', revokeObjectURL: () => {} })
  return links
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('saveFile', () => {
  const zip = new Uint8Array([80, 75, 3, 4])

  it("uses the app's save dialog where there is one, and makes no download link", async () => {
    const links = page()
    const save = vi.fn<Save>(() => Promise.resolve(true))
    expect(await saveFile(storeWith(save), 'site.zip', zip, 'application/zip')).toBe(true)
    expect(save).toHaveBeenCalledWith('site.zip', zip, 'application/zip')
    expect(links).toEqual([])
  })
  it('says so when the person cancels the dialog', async () => {
    page()
    expect(
      await saveFile(
        storeWith(() => Promise.resolve(false)),
        'site.zip',
        zip,
        'application/zip',
      ),
    ).toBe(false)
  })
  it('downloads through a link in a browser, pressed while it is in the page', async () => {
    vi.useFakeTimers()
    const links = page()
    expect(await saveFile(storeWith(), 'site.zip', zip, 'application/zip')).toBe(true)
    expect(links).toEqual([expect.objectContaining({ href: 'blob:site', download: 'site.zip', clicked: true, attached: false })])
  })
})
