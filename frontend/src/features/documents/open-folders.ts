/**
 * Which sidebar folders the user opened or closed, per workspace, so the tree looks the same
 * after a reload. Folders never touched follow the current page (its ancestors open).
 */
const keyFor = (workspaceId: string) => `collabdocs:open-folders:${workspaceId}`

export type OpenFolders = Record<string, boolean>

export function readOpenFolders(workspaceId: string): OpenFolders {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyFor(workspaceId)) ?? '{}')
    return typeof value === 'object' && value !== null ? (value as OpenFolders) : {}
  } catch {
    return {}
  }
}

export function saveOpenFolders(workspaceId: string, value: OpenFolders): void {
  try {
    localStorage.setItem(keyFor(workspaceId), JSON.stringify(value))
  } catch {
    // Storage blocked: the tree simply forgets after a reload.
  }
}
