/** Where a signed-in user lands by default. */
export const HOME_PATH = '/'

/** Router state used to send the user back to the page they asked for after logging in. */
export interface ReturnToState {
  from?: string
}

/**
 * Accepts only a path inside this app ("/w/123?tab=x"). Anything else, including
 * "//evil.example" and "https://...", falls back to the home page, so a crafted link can
 * never redirect a user to another site after login.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string') return HOME_PATH
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return HOME_PATH
  return value
}
