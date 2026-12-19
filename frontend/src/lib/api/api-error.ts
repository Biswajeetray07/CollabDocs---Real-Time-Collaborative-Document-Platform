/** One field-level problem from the backend's 400 "Validation failed" response. */
export interface FieldError {
  field: string
  message: string
}

/** Status used for requests that never got an HTTP response (offline, server down, CORS). */
export const NETWORK_ERROR_STATUS = 0

const NETWORK_ERROR_MESSAGE =
  "Can't reach CollabDocs right now. Check your connection and try again."

/**
 * Every failed API call rejects with an ApiError, so screens handle one error shape.
 * Mirrors the backend's `{ success: false, error: { message, statusCode, details? } }`.
 */
export class ApiError extends Error {
  readonly status: number
  readonly details: readonly FieldError[]
  /** Seconds from the Retry-After header (rate limits, 503), when the server sent one. */
  readonly retryAfterSeconds: number | null

  constructor(
    message: string,
    status: number,
    details: readonly FieldError[] = [],
    retryAfterSeconds: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
    this.retryAfterSeconds = retryAfterSeconds
  }

  static network(): ApiError {
    return new ApiError(NETWORK_ERROR_MESSAGE, NETWORK_ERROR_STATUS)
  }

  get isNetworkError(): boolean {
    return this.status === NETWORK_ERROR_STATUS
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/** A message that is safe to show to the user for any thrown value. */
export function getErrorMessage(error: unknown): string {
  if (isApiError(error)) return error.message
  return 'Something went wrong. Please try again.'
}

/**
 * Field errors keyed by field name, for showing messages under form inputs.
 * Only the first message per field is kept.
 */
export function getFieldErrors(error: unknown): Record<string, string> {
  if (!isApiError(error)) return {}
  const result: Record<string, string> = {}
  for (const { field, message } of error.details) {
    if (!(field in result)) result[field] = message
  }
  return result
}
