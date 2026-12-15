export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;

    // Captures the call stack and removes this constructor from it
    Error.captureStackTrace(this, this.constructor);
  }
}

// 400 Bad Request — Validation or invalid input format
export class BadRequestError extends AppError {
  constructor(message = "Bad request") {
    super(message, 400);
  }
}

// 401 Unauthorized — Authentication is missing or invalid (e.g. bad password, invalid JWT)
export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") {
    super(message, 401);
  }
}

// 403 Forbidden — Authenticated, but lacks permission to access resource
export class ForbiddenError extends AppError {
  constructor(message = "Forbidden") {
    super(message, 403);
  }
}

// 404 Not Found — Resource does not exist
export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404);
  }
}

// 409 Conflict — Resource state conflict (e.g. duplicate email during registration)
export class ConflictError extends AppError {
  constructor(message = "Resource already exists") {
    super(message, 409);
  }
}

// 429 Too Many Requests — a rate limit was exceeded (SEC-01). The error handler sends
// `retryAfterSeconds` as the Retry-After header.
export class TooManyRequestsError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = "Too many requests. Please try again later.") {
    super(message, 429);
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

// 503 Service Unavailable — Downstream infrastructure (database, network) temporarily unavailable
export class ServiceUnavailableError extends AppError {
  constructor(message = "Service temporarily unavailable") {
    super(message, 503);
  }
}
