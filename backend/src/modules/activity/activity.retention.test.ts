import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  runActivityRetention,
  startActivityRetentionSchedule,
  ACTIVITY_RETENTION_DAYS,
  ACTIVITY_RETENTION_INTERVAL_MS,
} from "./activity.retention.js";
import { activityRepository } from "./activity.repository.js";

vi.mock("./activity.repository.js", () => ({
  activityRepository: { deleteOlderThan: vi.fn() },
}));

const mockRepo = vi.mocked(activityRepository);

const NOW = new Date("2026-12-17T12:00:00.000Z");

beforeEach(() => {
  vi.resetAllMocks();
  mockRepo.deleteOlderThan.mockResolvedValue(3);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runActivityRetention", () => {
  it("keeps 60 days: deletes events created before now minus 60 days", async () => {
    expect(ACTIVITY_RETENTION_DAYS).toBe(60);

    await expect(runActivityRetention(NOW)).resolves.toBe(3);

    expect(mockRepo.deleteOlderThan).toHaveBeenCalledWith(new Date("2026-10-18T12:00:00.000Z"));
  });

  it("never throws: a database failure returns null", async () => {
    mockRepo.deleteOlderThan.mockRejectedValue(new Error("database down"));

    await expect(runActivityRetention(NOW)).resolves.toBeNull();
  });

  it("skips a run while another is still in flight", async () => {
    let finish: (count: number) => void = () => {};
    mockRepo.deleteOlderThan.mockImplementation(
      () => new Promise<number>((resolve) => (finish = resolve)),
    );

    const first = runActivityRetention(NOW);
    await expect(runActivityRetention(NOW)).resolves.toBeNull();
    finish(1);
    await expect(first).resolves.toBe(1);
    expect(mockRepo.deleteOlderThan).toHaveBeenCalledTimes(1);
  });
});

describe("startActivityRetentionSchedule", () => {
  it("runs once now, then every 24 hours until stopped", async () => {
    vi.useFakeTimers();

    const stop = startActivityRetentionSchedule();
    await vi.advanceTimersByTimeAsync(0);
    expect(mockRepo.deleteOlderThan).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(ACTIVITY_RETENTION_INTERVAL_MS);
    expect(mockRepo.deleteOlderThan).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(ACTIVITY_RETENTION_INTERVAL_MS * 2);
    expect(mockRepo.deleteOlderThan).toHaveBeenCalledTimes(2);
  });
});
