import { api } from '@/lib/api/client'
import type { SearchResults } from './types'

/**
 * The search bars find documents and folders by NAME (`in=name`): typing "air" finds
 * "Airline launch", not every document whose text says "repair". (The AI assistant searches
 * names and text on the server side.)
 */
export const searchApi = {
  /** Every workspace you belong to. */
  all: (query: string, signal?: AbortSignal) =>
    api.get<SearchResults>('/search', { query: { q: query, in: 'name' }, signal }),

  /** One workspace (members only). */
  workspace: (workspaceId: string, query: string, signal?: AbortSignal) =>
    api.get<SearchResults>(`/workspaces/${encodeURIComponent(workspaceId)}/search`, {
      query: { q: query, in: 'name' },
      signal,
    }),
}
