import { useQuery, type QueryKey } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { searchApi } from './api'
import { MIN_QUERY_LENGTH } from './types'

/**
 * A workspace's searches live under its key (leaving the workspace forgets them); searches of
 * every workspace under their own. The query text is the last part of each key.
 */
export const searchKeys = {
  all: (query: string) => ['search', 'all', query] as const,
  workspace: (workspaceId: string, query: string) =>
    [...workspaceKeys.detail(workspaceId), 'search', query] as const,
}

/** Results are worth reusing briefly (typing back and forth), not for long: documents change. */
const SEARCH_STALE_MS = 15_000

/** Everything in the key but the query text: which search it is. */
const scopeOf = (key: QueryKey | undefined) => JSON.stringify(key?.slice(0, -1))

/**
 * Searches `query` (already trimmed and debounced) in one workspace, or in all of them when
 * `workspaceId` is null. Nothing is sent below the minimum length. While a new query loads,
 * the previous results of the same search stay on screen (no flicker as you type).
 */
export function useSearch(workspaceId: string | null, query: string) {
  const queryKey = workspaceId ? searchKeys.workspace(workspaceId, query) : searchKeys.all(query)

  return useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      workspaceId ? searchApi.workspace(workspaceId, query, signal) : searchApi.all(query, signal),
    enabled: query.length >= MIN_QUERY_LENGTH,
    staleTime: SEARCH_STALE_MS,
    placeholderData: (previous, previousQuery) =>
      scopeOf(previousQuery?.queryKey) === scopeOf(queryKey) ? previous : undefined,
  })
}
