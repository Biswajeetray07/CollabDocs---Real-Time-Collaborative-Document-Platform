/** The signed-in user's role in a workspace (backend WorkspaceRole). */
export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER'

/** GET /api/workspaces items, and create/rename responses. Dates are ISO strings. */
export interface Workspace {
  id: string
  name: string
  /** Your role in it. */
  role: WorkspaceRole
  createdAt: string
  updatedAt: string
}

/** GET /api/workspaces/:id */
export interface WorkspaceDetail extends Workspace {
  membersCount: number
}
