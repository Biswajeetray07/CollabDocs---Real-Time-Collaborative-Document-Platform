import { Response } from 'express';

interface SuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    total: number;
    limit: number;
    offset: number;
  };
}

interface ErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function sendSuccess<T>(res: Response, data: T, statusCode = 200, meta?: SuccessResponse<T>['meta']): void {
  const payload: SuccessResponse<T> = { success: true, data };
  if (meta) {
    payload.meta = meta;
  }
  res.status(statusCode).json(payload);
}

export function sendError(res: Response, code: string, message: string, statusCode = 400, details?: unknown): void {
  const payload: ErrorResponse = {
    success: false,
    error: { code, message, details },
  };
  res.status(statusCode).json(payload);
}
