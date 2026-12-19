import { api } from '@/lib/api/client'
import type { SearchResults } from './types'

export const searchApi = {
  /** Every workspace you belong to. */
  all: (query: string, signal?: AbortSignal) =>
    api.get<SearchResults>('/search', { query: { q: query }, signal }),

  /** One workspace (members only). */
  workspace: (workspaceId: string, query: string, signal?: AbortSignal) =>
    api.get<SearchResults>(`/workspaces/${encodeURIComponent(workspaceId)}/search`, {
      query: { q: query },
      signal,
    }),
}
