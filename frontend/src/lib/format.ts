const longDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' })
const shortDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

function format(formatter: Intl.DateTimeFormat, iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : formatter.format(date)
}

/** "18 December 2026" (in the visitor's locale) from an ISO string; empty if unreadable. */
export const formatDate = (iso: string): string => format(longDate, iso)

/** "18 Dec 2026", for dates in lists and tables. */
export const formatShortDate = (iso: string): string => format(shortDate, iso)

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** "18 Dec 2026, 14:32", for messages and comments. */
export const formatDateTime = (iso: string): string => format(dateTime, iso)

const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

/** "14:32" (or "2:32 PM"), for messages within a day. */
export const formatTime = (iso: string): string => format(timeOnly, iso)

/** Same calendar day, in the visitor's time zone. */
export function isSameDay(a: string | number, b: string | number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "just now", "5m", "3h", "2d", then the date: compact times for feeds. */
export function formatTimeAgo(iso: string, now: number): string {
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return ''
  const elapsed = Math.max(0, now - time)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)}d`
  return format(shortDate, iso)
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

/** "just now", "5 minutes ago", "yesterday", "3 days ago", then the date: for "Updated …". */
export function formatRelative(iso: string, now: number): string {
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return ''
  const elapsed = Math.max(0, now - time)
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), 'minute')
  if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), 'hour')
  if (elapsed < 7 * DAY) return relative.format(-Math.floor(elapsed / DAY), 'day')
  return format(shortDate, iso)
}
