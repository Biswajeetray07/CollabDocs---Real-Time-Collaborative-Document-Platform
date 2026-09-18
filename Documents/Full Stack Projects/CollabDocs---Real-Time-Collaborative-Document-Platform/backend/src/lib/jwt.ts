import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';
import crypto from "node:crypto";


export interface TokenPayload {
  userId: string;
}

export interface ResetTokenPayload extends TokenPayload {
  passwordVersion: number;
}

function signToken<T extends object>(
  payload: T,
  secret: string,
  expiresIn: SignOptions['expiresIn']
): string {
  return jwt.sign(payload, secret, { expiresIn });
}

function verifyToken(
  token: string,
  secret: string
): Record<string, unknown> {
  const payload = jwt.verify(token, secret);
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Invalid token payload');
  }
  return payload as Record<string, unknown>;
}

export function signAccessToken(payload: TokenPayload): string {
  return signToken(
    payload,
    env.JWT_ACCESS_SECRET,
    env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn']
  );
}

export function signRefreshToken(payload: TokenPayload): string {
  return signToken(
    payload,
    env.JWT_REFRESH_SECRET,
    env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn']
  );
}

export function signResetToken(payload: ResetTokenPayload): string {
  return signToken(
    payload,
    env.JWT_RESET_SECRET,
    env.JWT_RESET_EXPIRES_IN as SignOptions['expiresIn']
  );
}

export function verifyAccessToken(token: string): TokenPayload {
  const payload = verifyToken(token, env.JWT_ACCESS_SECRET);
  if (typeof payload.userId !== 'string') {
    throw new Error('Invalid access token payload: missing userId');
  }
  return { userId: payload.userId };
}

export function verifyRefreshToken(token: string): TokenPayload {
  const payload = verifyToken(token, env.JWT_REFRESH_SECRET);
  if (typeof payload.userId !== 'string') {
    throw new Error('Invalid refresh token payload: missing userId');
  }
  return { userId: payload.userId };
}

export function verifyResetToken(token: string): ResetTokenPayload {
  const payload = verifyToken(token, env.JWT_RESET_SECRET);
  if (typeof payload.userId !== 'string' || typeof payload.passwordVersion !== 'number') {
    throw new Error('Invalid reset token payload: missing required fields');
  }
  return { 
    userId: payload.userId,
    passwordVersion: payload.passwordVersion 
  };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}