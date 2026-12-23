import { describe, it, expect, vi, afterEach } from "vitest";
import {
  activityRecorder,
  registerActivitySink,
  type ActivitySink,
  type RecordActivityInput,
} from "./activity.recorder.js";
import { workspaceChanges } from "../workspace-events/workspace-changes.js";

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000030";
const FOLDER_ID = "00000000-0000-4000-8000-000000000040";

const INPUT: RecordActivityInput = {
  workspaceId: WORKSPACE_ID,
  actorId: "00000000-0000-4000-8000-000000000001",
  type: "DOCUMENT_CREATED",
  documentId: DOCUMENT_ID,
  data: { documentName: "Plan" },
};

function makeSink(): { [K in keyof ActivitySink]: ReturnType<typeof vi.fn> } {
  return {
    record: vi.fn().mockResolvedValue(undefined),
    documentSnapshot: vi.fn().mockResolvedValue({ name: "Plan", folderId: null }),
    folderSnapshot: vi.fn().mockResolvedValue({ name: "Specs", parentFolderId: null }),
  };
}

let unregister: (() => void) | null = null;

afterEach(() => {
  unregister?.();
  unregister = null;
});

describe("activityRecorder without a sink (unit tests, before startup)", () => {
  it("does nothing and returns null snapshots", async () => {
    await expect(activityRecorder.record(INPUT)).resolves.toBeUndefined();
    await expect(activityRecorder.documentSnapshot(WORKSPACE_ID, DOCUMENT_ID)).resolves.toBeNull();
    await expect(activityRecorder.folderSnapshot(WORKSPACE_ID, FOLDER_ID)).resolves.toBeNull();
  });
});

describe("activityRecorder with a sink", () => {
  it("forwards records and snapshot reads to the sink", async () => {
    const sink = makeSink();
    unregister = registerActivitySink(sink as unknown as ActivitySink);

    await activityRecorder.record(INPUT);
    const document = await activityRecorder.documentSnapshot(WORKSPACE_ID, DOCUMENT_ID);
    const folder = await activityRecorder.folderSnapshot(WORKSPACE_ID, FOLDER_ID);

    expect(sink.record).toHaveBeenCalledWith(INPUT);
    expect(sink.documentSnapshot).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID);
    expect(sink.folderSnapshot).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(document).toEqual({ name: "Plan", folderId: null });
    expect(folder).toEqual({ name: "Specs", parentFolderId: null });
  });

  it("never throws: a failing sink is logged and swallowed", async () => {
    const sink = makeSink();
    sink.record.mockRejectedValue(new Error("database down"));
    sink.documentSnapshot.mockRejectedValue(new Error("database down"));
    sink.folderSnapshot.mockRejectedValue(new Error("database down"));
    unregister = registerActivitySink(sink as unknown as ActivitySink);

    await expect(activityRecorder.record(INPUT)).resolves.toBeUndefined();
    await expect(activityRecorder.documentSnapshot(WORKSPACE_ID, DOCUMENT_ID)).resolves.toBeNull();
    await expect(activityRecorder.folderSnapshot(WORKSPACE_ID, FOLDER_ID)).resolves.toBeNull();
  });

  it("tells members' tabs after storing, with the feed only when storing worked", async () => {
    const notifyActivity = vi.spyOn(workspaceChanges, "notifyActivity").mockImplementation(() => {});
    const sink = makeSink();
    unregister = registerActivitySink(sink as unknown as ActivitySink);

    await activityRecorder.record(INPUT);
    expect(notifyActivity).toHaveBeenLastCalledWith(WORKSPACE_ID, "DOCUMENT_CREATED", true);
    // Stored first, so a tab reloading the feed on the signal sees the new event
    expect(sink.record.mock.invocationCallOrder[0]).toBeLessThan(
      notifyActivity.mock.invocationCallOrder[0],
    );

    sink.record.mockRejectedValueOnce(new Error("database down"));
    await activityRecorder.record(INPUT);
    expect(notifyActivity).toHaveBeenLastCalledWith(WORKSPACE_ID, "DOCUMENT_CREATED", false);

    notifyActivity.mockRestore();
  });

  it("unregister removes only the sink it installed", async () => {
    const first = makeSink();
    const second = makeSink();
    const unregisterFirst = registerActivitySink(first as unknown as ActivitySink);
    unregister = registerActivitySink(second as unknown as ActivitySink);

    unregisterFirst(); // stale: the second sink stays installed
    await activityRecorder.record(INPUT);
    expect(second.record).toHaveBeenCalledTimes(1);
    expect(first.record).not.toHaveBeenCalled();

    unregister();
    unregister = null;
    await activityRecorder.record(INPUT);
    expect(second.record).toHaveBeenCalledTimes(1);
  });
});
