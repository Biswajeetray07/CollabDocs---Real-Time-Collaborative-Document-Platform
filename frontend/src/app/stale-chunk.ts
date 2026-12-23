/** After a new deploy, an open tab may ask for page code that no longer exists. */
export function isStaleChunkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    // The last one is Vite's, for a page's style file.
    /dynamically imported module|module script|Unable to preload CSS/i.test(error.message)
  )
}
