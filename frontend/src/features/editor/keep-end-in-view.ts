/**
 * Runs `draw`, and scrolls along with the end of what it draws, as text is being written there.
 * Once you scroll away from that end, the page stays where you put it.
 */
export function keepEndInView(end: () => Element | null | undefined, draw: () => void): void {
  const before = end()?.getBoundingClientRect()
  const follows = !before || (before.bottom > 0 && before.bottom <= window.innerHeight)
  draw()
  if (follows) end()?.scrollIntoView({ block: 'nearest' })
}
