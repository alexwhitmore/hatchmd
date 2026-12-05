/**
 * A docs site's API reference may call its API from the reader's browser (the Try it panel, see
 * packages/publish/src/apiTry.ts). The build lists those origins in api-connect.json, and only plain origins
 * (scheme, host, port) get into the page's connect-src, so a site can't write another directive into its policy
 */
export function withApiOrigins(csp: string, file: { data: Buffer } | null): string {
  // A list of ten origins is small: anything bigger isn't one, and isn't read on every page view
  if (!file || file.data.length > 4096 || !csp.includes("connect-src 'self'")) return csp
  let list: unknown
  try {
    list = JSON.parse(file.data.toString()) as unknown
  } catch {
    return csp
  }
  const origins = (Array.isArray(list) ? list : []).filter((o): o is string => typeof o === 'string' && /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(o)).slice(0, 10)
  return origins.length ? csp.replace("connect-src 'self'", `connect-src 'self' ${origins.join(' ')}`) : csp
}
