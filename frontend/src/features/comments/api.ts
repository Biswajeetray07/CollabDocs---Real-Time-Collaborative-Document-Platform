import { api } from '@/lib/api/client'
import type {
  DocumentComment,
  NewComment,
  OpenThreads,
  ResolvedThreadsPage,
} from './types'

const RESOLVED_PAGE_SIZE = 20

const commentPath = (commentId: string) => `/comments/${encodeURIComponent(commentId)}`

export const commentsApi = {
  /** Every open conversation of the document, with replies. */
  openThreads: (documentId: string, signal?: AbortSignal) =>
    api.get<OpenThreads>('/comments/threads', {
      query: { targetType: 'DOCUMENT', targetId: documentId },
      signal,
    }),

  /** One page of resolved conversations, newest first. */
  resolvedThreads: (documentId: string, cursor: string | null, signal?: AbortSignal) =>
    api.get<ResolvedThreadsPage>('/comments/threads/resolved', {
      query: { targetType: 'DOCUMENT', targetId: documentId, limit: RESOLVED_PAGE_SIZE, cursor },
      signal,
    }),

  create: (documentId: string, comment: NewComment) =>
    api.post<DocumentComment>('/comments', {
      targetType: 'DOCUMENT',
      targetId: documentId,
      ...comment,
    }),

  /** Your own comments only. */
  update: (commentId: string, content: string) =>
    api.patch<DocumentComment>(commentPath(commentId), { content }),

  /** Your own comments only. Deleting a conversation's first comment deletes its replies. */
  remove: (commentId: string) => api.delete<unknown>(commentPath(commentId)),

  /** Anyone who may comment; conversations (first comments) only. */
  resolve: (commentId: string, resolved: boolean) =>
    api.patch<DocumentComment>(`${commentPath(commentId)}/resolve`, { resolved }),
}
