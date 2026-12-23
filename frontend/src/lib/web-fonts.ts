const stylesheets = new Map<string, Promise<unknown>>()

function loadStylesheet(family: string): Promise<unknown> {
  let loading = stylesheets.get(family)
  if (!loading) {
    loading = new Promise((resolve) => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = `https://fonts.googleapis.com/css2?family=${family}&display=swap`
      link.onload = resolve
      link.onerror = resolve
      document.head.append(link)
    })
    stylesheets.set(family, loading)
  }
  return loading
}

/**
 * Loads fonts of Google Fonts that only some pages use. `families` as in its addresses; `faces` are
 * the ones needed, as in CSS. Resolves when they can be used; without a connection others take
 * their place.
 */
export async function loadWebFonts(families: string[], faces: string[]): Promise<void> {
  // One by one: a family that cannot be loaded must not take the others with it.
  await Promise.all(families.map(loadStylesheet))
  await Promise.allSettled(faces.map((face) => document.fonts.load(face)))
}
