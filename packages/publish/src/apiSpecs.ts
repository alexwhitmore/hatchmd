// Some sites fetch their OpenAPI spec when they build (Prisma's lib/openapi.ts reads https://api.prisma.io/v1/doc), so
// the repository has API pages but no spec. A migration fetches it the same way, so the import can write those
// pages out. Node only: it goes to the network.

const dec = new TextDecoder()
const enc = new TextEncoder()

/**
 * Adds the specs a site fetches at build time to its files, when its API pages need one and none is there. Gives
 * back how many were fetched
 */
export async function fetchApiSpecs(files: { path: string; data: Uint8Array }[]): Promise<number> {
  const needs = files.some((f) => /\.mdx?$/i.test(f.path) && /\boperations=\{\[/.test(dec.decode(f.data)))
  const has = files.some((f) => /\.json$/i.test(f.path) && /"(openapi|swagger)"\s*:/.test(dec.decode(f.data.subarray(0, 400))))
  if (!needs || has) return 0
  const urls = new Set<string>()
  for (const f of files) {
    if (!/(^|\/)[\w-]*openapi[\w-]*\.[cm]?[jt]sx?$/i.test(f.path) || f.path.includes('node_modules')) continue
    for (const m of dec.decode(f.data).matchAll(/["'`](https:\/\/[^"'`\s$]+)["'`]/g)) urls.add(m[1]!)
  }
  let got = 0
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { accept: 'application/json' } })
      if (!res.ok) continue
      const spec = (await res.json()) as { openapi?: string; swagger?: string; paths?: unknown; servers?: { url?: string }[] }
      if (!spec.paths || !(spec.openapi || spec.swagger)) continue
      // A spec served without servers is called at the host it came from
      if (!spec.servers?.length) spec.servers = [{ url: new URL(url).origin }]
      files.push({ path: `.hatch-openapi/spec-${++got}.json`, data: enc.encode(JSON.stringify(spec)) })
    } catch {
      // offline, or not a spec
    }
  }
  return got
}
