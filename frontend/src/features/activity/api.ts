import { api } from '@/lib/api/client'
import type { ActivityPage } from './types'

export const activityApi = {
  /** One page of the workspace's feed, newest first; `cursor` comes from the previous page. */
  list: (workspaceId: string, limit: number, cursor: string | undefined, signal?: AbortSignal) =>
    api.get<ActivityPage>(`/workspaces/${encodeURIComponent(workspaceId)}/activity`, {
      query: { limit, cursor },
      signal,
    }),
}
