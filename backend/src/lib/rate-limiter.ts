/**
 * SEC-01: in-process fixed-window rate limiter.
 *
 * Counts hits per key inside a window of `windowMs`; the (max + 1)th hit in a window is
 * refused until the window ends. State lives in this process's memory, which is correct for
 * the current single-instance deployment; running several instances would need a shared store.
 *
 * Memory is bounded: at most `maxKeys` windows are kept. When full, expired windows are
 * swept first; if it is still full, the oldest window is dropped (Map keeps insertion order).
 * Dropping only ever forgets a count, so under a flood of distinct keys a limit can reset
 * early, but memory never grows without bound.
 */

export interface RateLimiterOptions {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Hits allowed per key per window. */
  max: number;
  /** Most windows kept in memory at once (default 10,000). */
  maxKeys?: number;
  /** Clock, injectable for tests (default Date.now). */
  now?: () => number;
}

export type RateLimitResult =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number };

interface Window {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_KEYS = 10_000;

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly windowMs: number;
  private readonly max: number;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(options: RateLimiterOptions) {
    if (!Number.isInteger(options.windowMs) || options.windowMs <= 0) {
      throw new Error("windowMs must be a positive integer");
    }
    if (!Number.isInteger(options.max) || options.max <= 0) {
      throw new Error("max must be a positive integer");
    }
    const maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
    if (!Number.isInteger(maxKeys) || maxKeys <= 0) {
      throw new Error("maxKeys must be a positive integer");
    }

    this.windowMs = options.windowMs;
    this.max = options.max;
    this.maxKeys = maxKeys;
    this.now = options.now ?? Date.now;
  }

  /** Records one hit for `key` and says whether it is within the limit. */
  hit(key: string): RateLimitResult {
    const now = this.now();
    let window = this.windows.get(key);

    if (window === undefined || window.resetAt <= now) {
      if (window !== undefined) {
        // Expired: re-inserted below so it moves to the newest position
        this.windows.delete(key);
      }
      this.makeRoom(now);
      window = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, window);
    }

    window.count += 1;

    if (window.count > this.max) {
      return { allowed: false, retryAfterSeconds: Math.ceil((window.resetAt - now) / 1000) };
    }
    return { allowed: true, remaining: this.max - window.count };
  }

  /** Forgets every window (tests, and nothing else). */
  reset(): void {
    this.windows.clear();
  }

  /** Number of windows currently held. */
  get size(): number {
    return this.windows.size;
  }

  private makeRoom(now: number): void {
    if (this.windows.size < this.maxKeys) return;

    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }

    while (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.keys().next();
      if (oldest.done) break;
      this.windows.delete(oldest.value);
    }
  }
}
