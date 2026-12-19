import { ApiError, type FieldError } from './api-error'
import { refreshAccessToken } from './refresh'
import { getAccessToken, notifySessionExpired } from './token-store'

/** Every backend route lives under /api (proxied to the backend in development). */
const API_BASE = '/api'

type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue>

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Sent as JSON. */
  body?: unknown
  /** Appended to the URL; null and undefined values are left out. */
  query?: QueryParams
  /** Lets React Query cancel requests that are no longer needed. */
  signal?: AbortSignal
  /**
   * Send the access token and renew it on a 401 (default true). Set false for the public
   * auth endpoints (login, register, ...), where a 401 is a real answer, not an expired token.
   */
  auth?: boolean
}

/**
 * Calls the backend and returns the `data` of its `{ success: true, data }` envelope.
 * Rejects with an ApiError for any failure.
 *
 * On a 401 from an authenticated request the access token is renewed once (see refresh.ts)
 * and the request retried once. If the session cannot be renewed, the app is told the session
 * expired and the user is sent to the login page.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { auth = true } = options
  const tokenUsed = auth ? getAccessToken() : null

  let response = await send(path, options, tokenUsed)

  if (response.status === 401 && auth) {
    const current = getAccessToken()
    // Another request may already have renewed the token while this one was in flight.
    const freshToken =
      current !== null && current !== tokenUsed ? current : await refreshAccessToken()

    if (freshToken === null) {
      notifySessionExpired()
      return parse<T>(response)
    }
    response = await send(path, options, freshToken)
  }

  return parse<T>(response)
}

/** Shorthands: api.get<User>('/users/me'), api.post<T>('/workspaces', { name }) ... */
export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
}

async function send(
  path: string,
  options: RequestOptions,
  accessToken: string | null,
): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`

  try {
    return await fetch(buildUrl(path, options.query), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      // The refresh cookie is scoped to /api/auth; same-origin requests send it anyway, this
      // keeps it working if the API is ever served from another origin.
      credentials: 'include',
      signal: options.signal,
    })
  } catch (error) {
    // Let React Query see its own cancellations unchanged.
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw ApiError.network()
  }
}

function buildUrl(path: string, query?: QueryParams): string {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  if (!query) return url

  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined) params.append(key, String(value))
  }
  const search = params.toString()
  return search ? `${url}?${search}` : url
}

interface ErrorBody {
  error?: { message?: unknown; details?: unknown }
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T

  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Empty or non-JSON body (e.g. a proxy error page); handled below.
  }

  if (response.ok) {
    if (body && typeof body === 'object' && 'data' in body) {
      return (body as { data: T }).data
    }
    throw new ApiError('Unexpected response from the server.', response.status)
  }

  const error = (body as ErrorBody | null)?.error
  const message =
    typeof error?.message === 'string' && error.message
      ? error.message
      : defaultMessage(response.status)
  const retryAfter = Number(response.headers.get('Retry-After'))

  throw new ApiError(
    message,
    response.status,
    toFieldErrors(error?.details),
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  )
}

function toFieldErrors(details: unknown): FieldError[] {
  if (!Array.isArray(details)) return []
  return details.filter(
    (item): item is FieldError =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as FieldError).field === 'string' &&
      typeof (item as FieldError).message === 'string',
  )
}

function defaultMessage(status: number): string {
  if (status === 429) return 'Too many attempts. Please wait a moment and try again.'
  if (status >= 500) return 'The server had a problem. Please try again.'
  return 'Request failed. Please try again.'
}
