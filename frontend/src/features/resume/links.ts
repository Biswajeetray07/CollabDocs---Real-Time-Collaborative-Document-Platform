/** A web address as it is shown and printed: "https://github.com/asha/" is "github.com/asha". */
export function shortLink(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}
