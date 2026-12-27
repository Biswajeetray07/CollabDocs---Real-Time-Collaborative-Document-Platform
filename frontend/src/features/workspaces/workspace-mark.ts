/**
 * The app's colours, each with lettering that reads on white pages and in the dark navigation
 * alike (the tokens change there; amber does not, so its letter is always black).
 */
const MARK_COLORS = [
  'bg-primary text-on-primary',
  'bg-sky-deep text-canvas',
  'bg-sky text-canvas',
  'bg-amber text-black',
] as const

/**
 * The colour of a workspace's small square with its first letter. Taken from its id, so a
 * workspace looks the same on every screen and for every member.
 */
export function workspaceMarkColor(workspaceId: string): string {
  let hash = 0
  for (let index = 0; index < workspaceId.length; index += 1) {
    hash = (hash * 31 + workspaceId.charCodeAt(index)) >>> 0
  }
  return MARK_COLORS[hash % MARK_COLORS.length]
}
