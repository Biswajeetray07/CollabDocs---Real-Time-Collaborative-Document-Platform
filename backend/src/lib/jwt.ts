import jwt, { SignOptions, type Algorithm } from 'jsonwebtoken';
import { env } from '../config/env.js';
import crypto from "node:crypto";


export interface TokenPayload {
  userId: string;
}

function signToken<T extends object>(
  payload: T,
  secret: string,
  expiresIn: SignOptions['expiresIn'],
  jwtid?: string
): string {
  return jwt.sign(payload, secret, jwtid ? { expiresIn, jwtid } : { expiresIn });
}

// SEC-09: every token this app issues is HS256 (jsonwebtoken's default for string secrets);
// verification accepts nothing else, not even the other HMAC variants.
const VERIFY_ALGORITHMS: Algorithm[] = ['HS256'];

function verifyToken(
  token: string,
  secret: string
): Record<string, unknown> {
  const payload = jwt.verify(token, secret, { algorithms: VERIFY_ALGORITHMS });
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Invalid token payload');
  }
  return payload as Record<string, unknown>;
}

// ─── SEC-09: token purpose ──────────────────────────────────────────────────

export type TokenPurpose = 'access' | 'refresh';

/**
 * Rejects a token whose `typ` claim is missing or names a different purpose. Every access and
 * refresh token this app signs carries `typ`, so a token without it was not issued for this use.
 */
function assertTokenPurpose(
  payload: Record<string, unknown>,
  expected: TokenPurpose,
): void {
  if (payload.typ !== expected) {
    throw new Error(`Invalid ${expected} token payload: wrong token type`);
  }
}

export interface AccessTokenPayload extends TokenPayload {
  /** User.tokenVersion at issuance. Omitted ≡ 0 (tokens issued before SEC-04). */
  tv?: number;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return signToken(
    { ...payload, typ: 'access' satisfies TokenPurpose },
    env.JWT_ACCESS_SECRET,
    env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn']
  );
}

// A random `jti` per token: `iat` has 1-second resolution, so without it two refresh
// tokens for the same user in the same second are identical and collide on the unique
// Session.tokenHash.
export function signRefreshToken(payload: TokenPayload): string {
  return signToken(
    { ...payload, typ: 'refresh' satisfies TokenPurpose },
    env.JWT_REFRESH_SECRET,
    env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
    crypto.randomUUID()
  );
}

/**
 * Absolute expiry of a token this process just signed, read from its own `exp` claim.
 * This is the single source of truth for refresh lifetime: jsonwebtoken has already parsed
 * the configured duration (e.g. "7d", "90m"; a bare "3600" means milliseconds), so callers
 * never re-parse it. Not a verifier: only pass tokens freshly produced by the sign* helpers.
 */
export function getTokenExpiresAt(token: string): Date {
  const payload = jwt.decode(token);
  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp)
  ) {
    throw new Error('Token is missing a valid exp claim');
  }
  return new Date(payload.exp * 1000);
}

export interface VerifiedAccessTokenPayload extends TokenPayload {
  exp: number;
  /** Token version; 0 for tokens issued without a `tv` claim. */
  tv: number;
}

export function verifyAccessToken(token: string): VerifiedAccessTokenPayload {
  const payload = verifyToken(token, env.JWT_ACCESS_SECRET);
  assertTokenPurpose(payload, 'access');
  if (typeof payload.userId !== 'string') {
    throw new Error('Invalid access token payload: missing userId');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('Invalid access token payload: missing or invalid exp');
  }
  let tv = 0;
  if (payload.tv !== undefined) {
    if (typeof payload.tv !== 'number' || !Number.isInteger(payload.tv) || payload.tv < 0) {
      throw new Error('Invalid access token payload: invalid tv');
    }
    tv = payload.tv;
  }
  return { userId: payload.userId, exp: payload.exp, tv };
}

export function verifyRefreshToken(token: string): TokenPayload {
  const payload = verifyToken(token, env.JWT_REFRESH_SECRET);
  assertTokenPurpose(payload, 'refresh');
  if (typeof payload.userId !== 'string') {
    throw new Error('Invalid refresh token payload: missing userId');
  }
  return { userId: payload.userId };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}