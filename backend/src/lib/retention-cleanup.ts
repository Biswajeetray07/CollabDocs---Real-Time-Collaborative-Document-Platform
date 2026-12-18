import { authRepository } from "../modules/auth/auth.repository.js";
import { logger } from "./logger.js";

// ---------------------------------------------------------------------------
// DATA-07 — periodic retention cleanup for expired auth records.
//
// Deletes sessions, pending sign-ups and password reset OTPs whose
// `expiresAt` is strictly before the run's cutoff (the time the run started).
// Each delete is one idempotent bulk statement, so several app instances
// running this concurrently is harmless: they delete disjoint or already-gone
// rows. Notification retention is intentionally not handled here.
// ---------------------------------------------------------------------------

export const RETENTION_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface RetentionCleanupResult {
  sessions: number;
  pendingRegistrations: number;
  passwordResets: number;
}

// Prevents overlapping runs within this process (e.g. a slow run still going when the next tick fires).
let inFlight = false;

/**
 * Runs one cleanup pass with a single cutoff for all three tables.
 * Never throws: failures are logged and the next scheduled run retries.
 * Returns null when skipped (a run is already in progress) or when the run failed.
 */
export async function runRetentionCleanup(
  now: Date = new Date(),
): Promise<RetentionCleanupResult | null> {
  if (inFlight) {
    logger.warn("Retention cleanup skipped: previous run is still in progress");
    return null;
  }

  inFlight = true;
  try {
    const cutoff = now;
    const sessions = await authRepository.deleteExpiredSessions(cutoff);
    const pendingRegistrations = await authRepository.deleteExpiredPendingRegistrations(cutoff);
    const passwordResets = await authRepository.deleteExpiredPasswordResets(cutoff);

    const result: RetentionCleanupResult = { sessions, pendingRegistrations, passwordResets };
    logger.info({ ...result, cutoff: cutoff.toISOString() }, "Retention cleanup completed");
    return result;
  } catch (err) {
    logger.error({ err }, "Retention cleanup failed");
    return null;
  } finally {
    inFlight = false;
  }
}

/**
 * Starts the cleanup schedule: one run immediately (not awaited, so it never delays
 * startup), then one every 24 hours. The interval is unref'd so it never keeps the
 * process alive. Returns a stop function to call during graceful shutdown.
 */
export function startRetentionCleanupSchedule(): () => void {
  void runRetentionCleanup();

  const timer = setInterval(() => {
    void runRetentionCleanup();
  }, RETENTION_CLEANUP_INTERVAL_MS);
  timer.unref();

  return () => clearInterval(timer);
}
