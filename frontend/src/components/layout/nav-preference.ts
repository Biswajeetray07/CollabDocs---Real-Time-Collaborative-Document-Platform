/**
 * Whether each user keeps the navigation narrowed to icons, on this device. Keyed by user, like
 * the last workspace: another account on the same browser has its own choice.
 */
const keyFor = (userId: string) => `collabdocs:nav-collapsed:${userId}`

export function readNavCollapsed(userId: string): boolean {
  try {
    return localStorage.getItem(keyFor(userId)) === '1'
  } catch {
    return false
  }
}

export function rememberNavCollapsed(userId: string, collapsed: boolean): void {
  try {
    if (collapsed) localStorage.setItem(keyFor(userId), '1')
    else localStorage.removeItem(keyFor(userId))
  } catch {
    // Storage blocked: the choice lasts until the page is reloaded.
  }
}
