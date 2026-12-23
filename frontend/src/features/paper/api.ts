import { api } from '@/lib/api/client'
import type { SoughtSource } from './found-reference'
import type { PaperDetails, PaperSource, SourceInput } from './types'

const paperPath = (workspaceId: string, documentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/paper`

/** Sources are changed one by one, so two people adding one at the same time both keep theirs. */
export type PaperChanges = Partial<Omit<PaperDetails, 'sources'>>

/** The source that was changed, and all of them as they are now. */
export interface SourceChange {
  id: string
  sources: PaperSource[]
}

/** The key of each source that was sent, new or not, in order; and all of the paper's sources. */
export interface SourcesAdded {
  ids: string[]
  sources: PaperSource[]
}

/** A work that was found for some words, with what helps to choose. */
export interface FoundWork {
  source: SourceInput
  /** Its beginning; empty when there is none. */
  abstract: string
  /** How many other works cite it. */
  citedBy: number
}

export const paperApi = {
  get: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<PaperDetails>(paperPath(workspaceId, documentId), { signal }),

  /** Only what is given changes; authors and keywords are sent as whole lists. */
  update: (workspaceId: string, documentId: string, changes: PaperChanges) =>
    api.patch<PaperDetails>(paperPath(workspaceId, documentId), changes),

  /** What Crossref or DataCite knows about a DOI. Nothing is saved. */
  lookUpDoi: (workspaceId: string, documentId: string, doi: string) =>
    api.post<SourceInput>(`${paperPath(workspaceId, documentId)}/doi`, { doi }),

  /** Adds the source, or changes the one with this id. */
  saveSource: (workspaceId: string, documentId: string, id: string | null, source: SourceInput) => {
    const path = `${paperPath(workspaceId, documentId)}/sources`
    return id === null
      ? api.post<SourceChange>(path, source)
      : api.put<SourceChange>(`${path}/${encodeURIComponent(id)}`, source)
  },

  /** Adds those the paper does not have yet. */
  addSources: (workspaceId: string, documentId: string, sources: SourceInput[]) =>
    api.post<SourcesAdded>(`${paperPath(workspaceId, documentId)}/sources/import`, { sources }),

  /** The record of a source by its DOI or title; null if there is none. Nothing is saved. */
  findSource: (
    workspaceId: string,
    documentId: string,
    sought: SoughtSource,
    signal?: AbortSignal,
  ) =>
    api.post<{ source: SourceInput | null }>(
      `${paperPath(workspaceId, documentId)}/find-source`,
      sought,
      { signal },
    ),

  /** Works about these words at Crossref, the best match first. Nothing is saved. */
  searchSources: (workspaceId: string, documentId: string, words: string) =>
    api.post<{ results: FoundWork[] }>(`${paperPath(workspaceId, documentId)}/search-sources`, {
      words,
    }),

  deleteSource: (workspaceId: string, documentId: string, id: string) =>
    api.delete<SourceChange>(
      `${paperPath(workspaceId, documentId)}/sources/${encodeURIComponent(id)}`,
    ),
}
