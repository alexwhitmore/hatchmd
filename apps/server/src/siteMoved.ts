/** The page a site build writes for an address that moved (see `buildSite`'s redirects) */
const MOVED = /^<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Moved<\/title><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=([^"]*)">/

/**
 * Where a site's page sends readers, when it's one of the build's "moved"
 * pages: an address on the same site (under `base`), or another site's,
 * but only from a site's own origin (`ownOrigin`). The app's origin never
 * sends anyone elsewhere: there the page itself says where it went.
 * Null for any other page.
 */
export function moved(file: string, data: Buffer, base: string, ownOrigin: boolean): string | null {
  if (!file.endsWith('index.html') || data.length > 4096) return null
  const m = MOVED.exec(data.toString('utf8'))
  if (!m) return null
  const target = m[1]!.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
  const there = new URL(target, `http://site/${file}`)
  if (there.host === 'site' && !/^[a-z][\w+.-]*:/i.test(target)) return `${base}${there.pathname.slice(1)}${there.hash}`
  return ownOrigin && /^https?:\/\//i.test(target) ? target : null
}
