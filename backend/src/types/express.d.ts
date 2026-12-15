export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  isEmailVerified: boolean;
  createdAt: Date;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
    interface Locals {
      params?: unknown;
      query?: unknown;
      body?: unknown;
    }
  }
}
