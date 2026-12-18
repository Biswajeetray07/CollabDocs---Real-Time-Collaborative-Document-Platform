import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { authRepository } from "../modules/auth/auth.repository.js";
import { logger } from "./logger.js";
import {
  RETENTION_CLEANUP_INTERVAL_MS,
  runRetentionCleanup,
  startRetentionCleanupSchedule,
} from "./retention-cleanup.js";

// ---------------------------------------------------------------------------
// DATA-07 — scheduler unit tests. The repository and logger are mocked; no DB.
// ---------------------------------------------------------------------------

vi.mock("../modules/auth/auth.repository.js", () => ({
  authRepository: {
    deleteExpiredSessions: vi.fn(),
    deleteExpiredPendingRegistrations: vi.fn(),
    deleteExpiredPasswordResets: vi.fn(),
  },
}));

vi.mock("./logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const repo = vi.mocked(authRepository);
const log = vi.mocked(logger);

const FIXED_NOW = new Date("2026-11-07T03:00:00.000Z");

/** Lets the not-awaited cleanup run progress through its sequential awaits. */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
  repo.deleteExpiredSessions.mockResolvedValue(3);
  repo.deleteExpiredPendingRegistrations.mockResolvedValue(2);
  repo.deleteExpiredPasswordResets.mockResolvedValue(1);
});

afterEach(() => {
  // Restore spies before uninstalling fake timers so a spied global is never left in place.
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("runRetentionCleanup", () => {
  it("deletes from all three tables with the same cutoff and returns the counts", async () => {
    const result = await runRetentionCleanup();

    expect(result).toEqual({ sessions: 3, pendingRegistrations: 2, passwordResets: 1 });
    expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);
    expect(repo.deleteExpiredPendingRegistrations).toHaveBeenCalledTimes(1);
    expect(repo.deleteExpiredPasswordResets).toHaveBeenCalledTimes(1);

    const [sessionCutoff] = repo.deleteExpiredSessions.mock.calls[0];
    expect(sessionCutoff.getTime()).toBe(FIXED_NOW.getTime());
    expect(repo.deleteExpiredPendingRegistrations.mock.calls[0][0]).toBe(sessionCutoff);
    expect(repo.deleteExpiredPasswordResets.mock.calls[0][0]).toBe(sessionCutoff);

    expect(log.info).toHaveBeenCalledWith(
      expect.objectContaining({
        sessions: 3,
        pendingRegistrations: 2,
        passwordResets: 1,
        cutoff: FIXED_NOW.toISOString(),
      }),
      "Retention cleanup completed",
    );
  });

  it("logs a failure without throwing, and the next run still proceeds", async () => {
    const failure = new Error("connection terminated");
    repo.deleteExpiredSessions.mockRejectedValueOnce(failure);

    await expect(runRetentionCleanup()).resolves.toBeNull();
    expect(log.error).toHaveBeenCalledWith({ err: failure }, "Retention cleanup failed");
    expect(repo.deleteExpiredPendingRegistrations).not.toHaveBeenCalled();

    // The in-flight guard was released, so a later run is not skipped
    await expect(runRetentionCleanup()).resolves.toEqual({
      sessions: 3,
      pendingRegistrations: 2,
      passwordResets: 1,
    });
  });

  it("skips a run that starts while another run is still in progress", async () => {
    const pending = deferred<number>();
    repo.deleteExpiredSessions.mockReturnValueOnce(pending.promise);

    const first = runRetentionCleanup();
    await expect(runRetentionCleanup()).resolves.toBeNull();
    expect(log.warn).toHaveBeenCalledWith(
      "Retention cleanup skipped: previous run is still in progress",
    );
    expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);

    pending.resolve(5);
    await expect(first).resolves.toEqual({ sessions: 5, pendingRegistrations: 2, passwordResets: 1 });

    // Guard released after completion
    await expect(runRetentionCleanup()).resolves.not.toBeNull();
    expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(2);
  });
});

describe("startRetentionCleanupSchedule", () => {
  it("runs once immediately, then once every 24 hours", async () => {
    const stop = startRetentionCleanupSchedule();
    try {
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);
      expect(repo.deleteExpiredPasswordResets).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS - 1);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(2);
      expect(repo.deleteExpiredPasswordResets).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(3);
    } finally {
      stop();
    }
  });

  it("uses a 24-hour interval and unrefs it so it never keeps the process alive", async () => {
    const unref = vi.fn();
    const fakeHandle = { unref } as unknown as NodeJS.Timeout;
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockReturnValue(fakeHandle);
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(() => {});

    try {
      const stop = startRetentionCleanupSchedule();

      expect(RETENTION_CLEANUP_INTERVAL_MS).toBe(24 * 60 * 60 * 1000);
      expect(setIntervalSpy).toHaveBeenCalledTimes(1);
      expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), RETENTION_CLEANUP_INTERVAL_MS);
      expect(unref).toHaveBeenCalledTimes(1);

      stop();
      expect(clearIntervalSpy).toHaveBeenCalledWith(fakeHandle);

      // Let the immediate (not-awaited) run finish so it cannot leak into the next test
      await flushMicrotasks();
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });

  it("stop() clears the interval so no further runs are scheduled", async () => {
    const stop = startRetentionCleanupSchedule();
    await flushMicrotasks();
    expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    stop();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS * 3);
    await flushMicrotasks();
    expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);
  });

  it("logs a failed scheduled run without crashing and keeps the schedule running", async () => {
    const failure = new Error("database unavailable");
    repo.deleteExpiredSessions.mockRejectedValueOnce(failure);

    const stop = startRetentionCleanupSchedule();
    try {
      await flushMicrotasks();
      expect(log.error).toHaveBeenCalledWith({ err: failure }, "Retention cleanup failed");

      await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(2);
      expect(log.info).toHaveBeenCalledWith(
        expect.objectContaining({ sessions: 3 }),
        "Retention cleanup completed",
      );
    } finally {
      stop();
    }
  });

  it("does not start an overlapping run when the interval fires during a slow run", async () => {
    const pending = deferred<number>();
    repo.deleteExpiredSessions.mockReturnValueOnce(pending.promise);

    const stop = startRetentionCleanupSchedule();
    try {
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);

      // The initial run is still pending when the 24h tick fires
      await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        "Retention cleanup skipped: previous run is still in progress",
      );

      pending.resolve(0);
      await flushMicrotasks();
      expect(log.info).toHaveBeenCalledWith(
        expect.objectContaining({ sessions: 0 }),
        "Retention cleanup completed",
      );

      // The next tick runs normally once the slow run has finished
      await vi.advanceTimersByTimeAsync(RETENTION_CLEANUP_INTERVAL_MS);
      await flushMicrotasks();
      expect(repo.deleteExpiredSessions).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });
});
