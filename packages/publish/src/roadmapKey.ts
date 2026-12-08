// Apart from roadmap.ts, so an app reading votes needs only this, not the roadmap's pages

/** An item's public key. Give a note an `id` property to keep its votes when it's renamed or moved. */
export async function itemKey(path: string, id?: unknown): Promise<string> {
  const basis = typeof id === 'string' && id.trim() ? `id:${id.trim()}` : path
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`hatch-roadmap:${basis}`)))
  return Array.from(h.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('')
}
