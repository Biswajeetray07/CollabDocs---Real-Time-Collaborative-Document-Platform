const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:']

/**
 * A typed address made ready to store. Empty → null. Web and mail addresses only: anything else
 * (javascript:, data:...) is refused with undefined. "example.com" becomes "https://example.com".
 */
export function cleanUrl(input: string): string | null | undefined {
  const value = input.trim()
  if (!value) return null
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`
  try {
    const parsed = new URL(withScheme)
    if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) return undefined
    if (parsed.protocol !== 'mailto:' && !parsed.hostname.includes('.')) return undefined
    return parsed.href
  } catch {
    return undefined
  }
}

/** The whole address of a link already in a document, or null if it must not be opened. */
export function openableUrl(href: string): string | null {
  try {
    const parsed = new URL(href, window.location.origin)
    return ALLOWED_PROTOCOLS.includes(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}
