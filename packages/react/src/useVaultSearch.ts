import type { TeamHit } from '@hatch/team-model'
import { useMemo, useState } from 'react'
import { useHatch } from './provider.tsx'
import { useVaultVersion } from './useVaultVersion.ts'

export interface VaultSearch {
  query: string
  setQuery(q: string): void
  /** Best first. Empty while the query is */
  results: TeamHit[]
}

export interface VaultSearchOptions {
  /** Most full-text results to return (tasks matched by their properties come on top). 20 unless you say */
  limit?: number
  /** Start with this query */
  initial?: string
}

/**
 * Search over the vault: tasks by id, status, assignee or label first, then
 * every note by its text, from the vault's own index. Results follow the
 * vault as it changes.
 *
 *   const { query, setQuery, results } = useVaultSearch()
 */
export function useVaultSearch({ limit = 20, initial = '' }: VaultSearchOptions = {}): VaultSearch {
  const { team } = useHatch()
  const version = useVaultVersion()
  const [query, setQuery] = useState(initial)
  const results = useMemo(() => team.search(query, limit), [team, query, limit, version])
  return { query, setQuery, results }
}
