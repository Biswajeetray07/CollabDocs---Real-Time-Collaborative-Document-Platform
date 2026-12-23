import { api } from '@/lib/api/client'
import type { BlogChanges, BlogDetails, PublicPost } from './types'

const blogPath = (workspaceId: string, documentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/blog`

export const blogApi = {
  get: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<BlogDetails>(blogPath(workspaceId, documentId), { signal }),

  update: (workspaceId: string, documentId: string, changes: BlogChanges) =>
    api.patch<BlogDetails>(blogPath(workspaceId, documentId), changes),

  /** Notifies the workspace's owners and admins. */
  requestPublish: (workspaceId: string, documentId: string) =>
    api.post<BlogDetails>(`${blogPath(workspaceId, documentId)}/publish-request`),

  withdrawRequest: (workspaceId: string, documentId: string) =>
    api.delete<BlogDetails>(`${blogPath(workspaceId, documentId)}/publish-request`),

  /** Workspace owners and admins only (403 for everyone else). Also replaces the public copy. */
  publish: (workspaceId: string, documentId: string) =>
    api.post<BlogDetails>(`${blogPath(workspaceId, documentId)}/publication`),

  unpublish: (workspaceId: string, documentId: string) =>
    api.delete<BlogDetails>(`${blogPath(workspaceId, documentId)}/publication`),

  /** A published post, for anyone: sent without your account. */
  getPublic: (slug: string, signal?: AbortSignal) =>
    api.get<PublicPost>(`/blog/${encodeURIComponent(slug)}`, { signal, auth: false }),
}
