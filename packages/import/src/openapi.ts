// API reference pages from an OpenAPI spec. Fumadocs writes a page per operation that holds only
// <APIPage document="..." operations={[{ path, method }]} />, and Mintlify one whose front matter says
// `openapi: "POST /users"`. Both draw the page from the spec when the site builds, so the import writes it out:
// the method and path, parameters, the request body, code samples and each response with an example. The writing is
// @hatch/openapi's, which docs sites also use to build a reference from a spec in the vault.

import { operationMarkdown as writeOperation, type Spec } from '@hatch/openapi'

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']
const dec = new TextDecoder()
const enc = new TextEncoder()

/** The OpenAPI specs among the files, by path */
function specsIn(files: { path: string; data: Uint8Array }[]): Map<string, Spec> {
  const specs = new Map<string, Spec>()
  for (const f of files) {
    if (!/\.json$/i.test(f.path) || f.data.length > 20_000_000) continue
    const head = dec.decode(f.data.subarray(0, 400))
    if (!/"(openapi|swagger)"\s*:/.test(head)) continue
    try {
      const s = JSON.parse(dec.decode(f.data)) as Spec
      if (s.paths) specs.set(f.path, s)
    } catch {
      // not JSON after all
    }
  }
  return specs
}

/** The spec a page means: named by its document or file, else the only one */
function pick(specs: Map<string, Spec>, name: string): Spec | undefined {
  const n = name.replace(/^\.?\//, '').toLowerCase()
  // The nearest to the root wins, so es/openapi.json, a translation, doesn't stand in for openapi.json
  const hits = [...specs].filter(
    ([p]) =>
      n &&
      (p.toLowerCase() === n ||
        p.toLowerCase().endsWith(`/${n}`) ||
        p
          .toLowerCase()
          .split('/')
          .pop()!
          .replace(/\.json$/, '') === n),
  )
  const best = hits.toSorted((a, b) => a[0].split('/').length - b[0].split('/').length)[0]
  if (best) return best[1]
  return specs.size === 1 ? [...specs.values()][0] : undefined
}

/**
 * Writes each API page out from the site's OpenAPI spec, before the import reads it. Fumadocs' generated pages lose
 * their component code and get the operation instead; a Mintlify page gets it after its own text. Gives back how
 * many pages were written and how many named an operation no spec here has
 */
export function fillApiPages(files: { path: string; data: Uint8Array }[]): { filled: number; missing: number } {
  let filled = 0
  let missing = 0
  let specs: Map<string, Spec> | null = null
  for (const f of files) {
    if (!/\.mdx?$/i.test(f.path)) continue
    const text = dec.decode(f.data)
    const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text)
    const shown = fm ? (/^description:\s*["']?(.*?)["']?\s*$/m.exec(fm[1]!)?.[1] ?? '') : ''
    // Fumadocs: <APIPage document="x" operations={[{"path":"/a","method":"get"}]} />
    const fuma = /<\w+\s+document=["']([^"']*)["']\s+operations=\{(\[[\s\S]*?\])\}/.exec(text)
    // Mintlify: openapi: "file.json POST /users" or "POST /users"
    const mint = fm ? /^openapi:\s*["']?(?:(\S+\.json)\s+)?(get|post|put|patch|delete|head|options)\s+(\/[^"'\n]*?)["']?\s*$/im.exec(fm[1]!) : null
    if (!fuma && !mint) continue
    specs ??= specsIn(files)
    const spec = pick(specs, fuma ? fuma[1]! : (mint![1] ?? ''))
    let md: string | null = null
    let method = mint?.[2]
    if (spec && fuma) {
      try {
        const ops = JSON.parse(fuma[2]!) as { path?: string; method?: string }[]
        method = ops.length === 1 ? ops[0]!.method : undefined
        md =
          ops
            .map((o) => (o.path && o.method && METHODS.includes(o.method.toLowerCase()) ? writeOperation(spec, o.method, o.path, { shown }) : null))
            .filter(Boolean)
            .join('\n\n') || null
      } catch {
        md = null
      }
    } else if (spec && mint) md = writeOperation(spec, mint[2]!, mint[3]!.trim(), { shown })
    if (!md) {
      missing++
      continue
    }
    // The method goes in the front matter, so the sidebar can show it beside the page's name
    const tag = method && METHODS.includes(method.toLowerCase()) ? `method: ${method.toUpperCase()}\n` : ''
    // The operation is written out now, so the openapi key goes: a docs site that builds its reference from the spec
    // would otherwise add the operation again
    const head = fm
      ? fm[0]
          .replace(/^openapi:.*\n/m, '')
          .replace(/\n---\n?$/, `\n${tag.replace(/\n$/, '')}${tag ? '\n' : ''}---\n`)
          .replace(/\n\n---/, '\n---')
      : tag
        ? `---\n${tag}---\n`
        : ''
    // Fumadocs' page is generated code around the component, so the operation replaces it all
    const body = fuma ? '' : text.slice(fm ? fm[0].length : 0).trimEnd()
    f.data = enc.encode(`${head}${body ? `${body}\n\n` : '\n'}${md}\n`)
    filled++
  }
  return { filled, missing }
}
