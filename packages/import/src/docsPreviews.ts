import { dirname, sanitizeName } from '@hatch/vault'

/** The files a framed preview page may use */
const FRAME_FILE = /\.(html|m?js|css|json|svg|png|jpe?g|webp|woff2?)$/i

/**
 * Built previews of a docs site's examples: previews/<name>/index.html anywhere in the
 * import, made by the project's own build. The finder copies one into the vault on first
 * use (with the files beside it) and gives back its path there, or null when there's none
 */
export function previewFinder(files: { path: string; data: Uint8Array }[], out: Map<string, Uint8Array>): (name: string, near: string[]) => string | null {
  const pages = new Map<string, string[]>()
  for (const f of files) {
    const m = /(?:^|\/)previews\/(?:[^/]+\/)*?([^/]+)\/index\.html$/i.exec(f.path)
    if (m) pages.set(m[1]!.toLowerCase(), [...(pages.get(m[1]!.toLowerCase()) ?? []), f.path])
  }
  return (name, near) => {
    const list = pages.get(name.toLowerCase())
    if (!list?.length) return null
    // Builds of the same example for several styles (previews/radix-nova/button-demo, previews/base-nova/button-demo):
    // the one whose folders share most with the page's, like radix for a page in radix/
    const score = (p: string) => p.split('/').filter((seg) => near.some((n) => n && seg.toLowerCase().startsWith(n.toLowerCase()))).length
    const page = list.toSorted((a, b) => score(b) - score(a) || a.length - b.length)[0]!
    const dir = dirname(page)
    const to = `previews/${dir
      .slice(dir.toLowerCase().lastIndexOf('previews/') + 'previews/'.length)
      .split('/')
      .map((s) => sanitizeName(s) || 'demo')
      .join('/')}`
    if (!out.has(`${to}/index.html`)) for (const f of files) if (f.path.startsWith(`${dir}/`) && FRAME_FILE.test(f.path)) out.set(`${to}/${f.path.slice(dir.length + 1)}`, f.data)
    return `${to}/index.html`
  }
}
