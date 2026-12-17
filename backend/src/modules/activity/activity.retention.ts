import { activityRepository } from "./activity.repository.js";
import { logger } from "../../lib/logger.js";

/** How long workspace activity is kept (user decision, 2026-12-17). */
export const ACTIVITY_RETENTION_DAYS = 60;
export const ACTIVITY_RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

let inFlight = false;

/**
 * Deletes activity older than 60 days before `now`. One idempotent bulk statement, so several
 * instances running it is harmless. Never throws; returns the count, or null if skipped/failed.
 */
export async function runActivityRetention(now: Date = new Date()): Promise<number | null> {
  if (inFlight) {
    return null;
  }

  inFlight = true;
  try {
    const cutoff = new Date(now.getTime() - ACTIVITY_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const deleted = await activityRepository.deleteOlderThan(cutoff);
    logger.info({ deleted, cutoff: cutoff.toISOString() }, "Activity retention cleanup completed");
    return deleted;
  } catch (err) {
    logger.error({ err }, "Activity retention cleanup failed");
    return null;
  } finally {
    inFlight = false;
  }
}

/**
 * Runs once now (not awaited) and then daily, like the auth retention cleanup. The timer is
 * unref'd. Returns a stop function for graceful shutdown.
 */
export function startActivityRetentionSchedule(): () => void {
  void runActivityRetention();

  const timer = setInterval(() => {
    void runActivityRetention();
  }, ACTIVITY_RETENTION_INTERVAL_MS);
  timer.unref();

  return () => clearInterval(timer);
}
