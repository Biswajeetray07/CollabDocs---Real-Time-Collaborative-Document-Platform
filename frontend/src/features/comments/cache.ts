import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { commentKeys } from './queries'
import type { CommentThread, DocumentComment, OpenThreads, ResolvedThreadsPage } from './types'

/*
 * Every change to a document's comments, from this tab or from anyone else (live events), goes
 * through applyComment / forgetComment, so the open list and the resolved pages always agree and
 * a comment never shows twice. Nothing is reloaded unless the change cannot be placed (a
 * reopened conversation this tab never loaded: its replies are unknown).
 */

type ResolvedData = InfiniteData<ResolvedThreadsPage, string | null>

/** A change to a document's comments: what happened to which comment. */
export type CommentChange = 'created' | 'updated'

/** Oldest first, like the server (createdAt, then id). */
function olderFirst(a: DocumentComment, b: DocumentComment): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** The comment's fields with the replies the thread already has. */
function mergeThread(thread: CommentThread, comment: DocumentComment): CommentThread {
  return { ...comment, replies: thread.replies }
}

function upsertReply(thread: CommentThread, reply: DocumentComment): CommentThread {
  const exists = thread.replies.some((item) => item.id === reply.id)
  const replies = exists
    ? thread.replies.map((item) => (item.id === reply.id ? reply : item))
    : [...thread.replies, reply].sort(olderFirst)
  return { ...thread, replies }
}

function mapOpen(
  data: OpenThreads | undefined,
  change: (threads: CommentThread[]) => CommentThread[],
): OpenThreads | undefined {
  return data && { ...data, threads: change(data.threads) }
}

function mapResolved(
  data: ResolvedData | undefined,
  change: (threads: CommentThread[]) => CommentThread[],
): ResolvedData | undefined {
  return data && { ...data, pages: data.pages.map((page) => ({ ...page, items: change(page.items) })) }
}

function findResolved(data: ResolvedData | undefined, id: string): CommentThread | undefined {
  for (const page of data?.pages ?? []) {
    const thread = page.items.find((item) => item.id === id)
    if (thread) return thread
  }
  return undefined
}

export function applyComment(
  queryClient: QueryClient,
  workspaceId: string,
  documentId: string,
  comment: DocumentComment,
  change: CommentChange,
): void {
  const openKey = commentKeys.open(workspaceId, documentId)
  const resolvedKey = commentKeys.resolved(workspaceId, documentId)
  const open = queryClient.getQueryData<OpenThreads>(openKey)
  const resolved = queryClient.getQueryData<ResolvedData>(resolvedKey)

  // A reply: into its conversation, wherever that is shown.
  if (comment.parentId !== null) {
    const parentId = comment.parentId
    const place = (threads: CommentThread[]) =>
      threads.map((thread) => (thread.id === parentId ? upsertReply(thread, comment) : thread))
    queryClient.setQueryData<OpenThreads>(openKey, (data) => mapOpen(data, place))
    queryClient.setQueryData<ResolvedData>(resolvedKey, (data) => mapResolved(data, place))
    return
  }

  const inOpen = open?.threads.find((thread) => thread.id === comment.id)
  const inResolved = findResolved(resolved, comment.id)

  if (comment.resolvedAt !== null) {
    // Resolved (just now, or edited while resolved): out of the open list.
    queryClient.setQueryData<OpenThreads>(openKey, (data) =>
      mapOpen(data, (threads) => threads.filter((thread) => thread.id !== comment.id)),
    )
    if (inResolved) {
      queryClient.setQueryData<ResolvedData>(resolvedKey, (data) =>
        mapResolved(data, (threads) =>
          threads.map((thread) => (thread.id === comment.id ? mergeThread(thread, comment) : thread)),
        ),
      )
    } else if (resolved) {
      // Newly resolved: its place among the resolved pages comes from the server.
      void queryClient.invalidateQueries({ queryKey: resolvedKey })
    }
    return
  }

  // Open (new, edited, or reopened).
  if (inOpen) {
    queryClient.setQueryData<OpenThreads>(openKey, (data) =>
      mapOpen(data, (threads) =>
        threads.map((thread) => (thread.id === comment.id ? mergeThread(thread, comment) : thread)),
      ),
    )
    return
  }

  const known = inResolved ?? (change === 'created' ? { ...comment, replies: [] } : undefined)
  if (inResolved) {
    queryClient.setQueryData<ResolvedData>(resolvedKey, (data) =>
      mapResolved(data, (threads) => threads.filter((thread) => thread.id !== comment.id)),
    )
  }
  if (known) {
    const thread = mergeThread(known, comment)
    queryClient.setQueryData<OpenThreads>(openKey, (data) =>
      mapOpen(data, (threads) => [...threads, thread].sort(olderFirst)),
    )
  } else if (open) {
    // Reopened, but its replies were never loaded here.
    void queryClient.invalidateQueries({ queryKey: openKey })
  }
}

/** A comment was deleted: a conversation (with its replies) or one reply. */
export function forgetComment(
  queryClient: QueryClient,
  workspaceId: string,
  documentId: string,
  commentId: string,
): void {
  const drop = (threads: CommentThread[]) =>
    threads
      .filter((thread) => thread.id !== commentId)
      .map((thread) =>
        thread.replies.some((reply) => reply.id === commentId)
          ? { ...thread, replies: thread.replies.filter((reply) => reply.id !== commentId) }
          : thread,
      )
  queryClient.setQueryData<OpenThreads>(commentKeys.open(workspaceId, documentId), (data) =>
    mapOpen(data, drop),
  )
  queryClient.setQueryData<ResolvedData>(commentKeys.resolved(workspaceId, documentId), (data) =>
    mapResolved(data, drop),
  )
}

/** The cached comment data, to put back if an optimistic change is refused. */
export function snapshotComments(
  queryClient: QueryClient,
  workspaceId: string,
  documentId: string,
) {
  const openKey = commentKeys.open(workspaceId, documentId)
  const resolvedKey = commentKeys.resolved(workspaceId, documentId)
  const open = queryClient.getQueryData<OpenThreads>(openKey)
  const resolved = queryClient.getQueryData<ResolvedData>(resolvedKey)
  return () => {
    queryClient.setQueryData(openKey, open)
    queryClient.setQueryData(resolvedKey, resolved)
  }
}

/** Every resolved conversation loaded so far, newest first, each once. */
export function flattenResolved(
  data: { pages: readonly ResolvedThreadsPage[] } | undefined,
): CommentThread[] {
  const seen = new Set<string>()
  const result: CommentThread[] = []
  for (const page of data?.pages ?? []) {
    for (const thread of page.items) {
      if (seen.has(thread.id)) continue
      seen.add(thread.id)
      result.push(thread)
    }
  }
  return result
}
