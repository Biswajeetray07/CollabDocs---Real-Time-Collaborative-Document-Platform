/** The app's four colours: matte black, teal, coral and yellow, each with lettering that reads. */
const MARK_COLORS = [
  'bg-primary text-on-primary',
  'bg-sky-deep text-canvas',
  'bg-brand text-night',
  'bg-amber text-night',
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
