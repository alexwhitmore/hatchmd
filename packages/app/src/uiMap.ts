/**
 * Reads docs/ui-map.md, the names of the app's parts. The source overlay uses it
 * to name what's under the pointer, and uiMap.test.ts to keep the page true.
 */

/** One table row, by column name ("Name", "Also called", "Code", "Suite"...) */
export type MapRow = Record<string, string>

/** Every table row on the page, each read with its own table's header */
export function parseUiMap(text: string): MapRow[] {
  const rows: MapRow[] = []
  let header: string[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('|---')) continue
    if (!line.startsWith('| ')) {
      header = []
      continue
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim())
    if (header.length) rows.push(Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])))
    else header = cells
  }
  return rows
}

/** The paths in a row's code column, with the app package's prefix put back */
export function rowPaths(row: MapRow): string[] {
  const code = row.Code ?? row['Shared code'] ?? ''
  return [...code.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1]!)
    .filter((t) => /\.(tsx?|css|md)$|^packages\//.test(t))
    .map((p) => (/^(packages|docs|apps)\/|^[A-Z_]+\.md$/.test(p) ? p : `packages/app/src/${p}`))
}

/** Each file's names on the page, from the tables with a Name column */
export function namesByFile(rows: MapRow[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const row of rows) {
    if (!row.Name) continue
    for (const p of rowPaths(row)) out.set(p, [...(out.get(p) ?? []), row.Name])
  }
  return out
}
