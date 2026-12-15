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

export function sendSuccess<T>(res: Response, data: T, statusCode = 200, meta?: SuccessResponse<T>['meta']): void {
  const payload: SuccessResponse<T> = { success: true, data };
  if (meta) {
    payload.meta = meta;
  }
  res.status(statusCode).json(payload);
}
