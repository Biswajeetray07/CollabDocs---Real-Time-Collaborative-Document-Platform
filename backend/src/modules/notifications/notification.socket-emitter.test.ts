import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  NotificationSocketEmitter,
  NOTIFICATION_CREATED_EVENT,
} from "./notification.socket-emitter.js";
import { toNotificationDTO } from "./notification.dto.js";
import type { NotificationRecordWithActor } from "./notification.repository.js";
import { getIO } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";
import {
  NotificationEventType,
  DocumentRole,
  WorkspaceRole,
} from "../../generated/prisma/client.js";

// Mock the central Socket.IO accessor (same convention as membership.socket-emitter.test.ts)
vi.mock("../../lib/socket.js", () => ({
  getIO: vi.fn(),
  getUserRoom: (userId: string) => `user:${userId}`,
}));

// RT-02: post-commit delivery of persisted notifications
describe("NotificationSocketEmitter (RT-02)", () => {
  const RECIPIENT_A = "00000000-0000-4000-8000-00000000000a";
  const RECIPIENT_B = "00000000-0000-4000-8000-00000000000b";
  const ACTOR_ID = "00000000-0000-4000-8000-000000000002";
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
  const DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";

  function makeRoleChangedRecord(
    overrides: Partial<NotificationRecordWithActor> = {},
  ): NotificationRecordWithActor {
    return {
      id: "00000000-0000-4000-8000-000000000101",
      eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
      recipientId: RECIPIENT_A,
      actorId: ACTOR_ID,
      workspaceId: WORKSPACE_ID,
      documentId: null,
      data: {
        workspaceName: "Engineering",
        role: WorkspaceRole.EDITOR,
        previousRole: WorkspaceRole.VIEWER,
      },
      readAt: null,
      createdAt: new Date("2026-11-11T10:00:00.000Z"),
      actor: { id: ACTOR_ID, name: "Alice Owner" },
      ...overrides,
    };
  }

  function makeAccessCreatedRecord(
    overrides: Partial<NotificationRecordWithActor> = {},
  ): NotificationRecordWithActor {
    return {
      id: "00000000-0000-4000-8000-000000000102",
      eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      recipientId: RECIPIENT_B,
      actorId: ACTOR_ID,
      workspaceId: WORKSPACE_ID,
      documentId: DOCUMENT_ID,
      data: {
        documentTitle: "Roadmap",
        workspaceName: "Engineering",
        role: DocumentRole.EDITOR,
      },
      readAt: null,
      createdAt: new Date("2026-11-11T10:00:01.000Z"),
      actor: { id: ACTOR_ID, name: "Alice Owner" },
      ...overrides,
    };
  }

  let emitter: NotificationSocketEmitter;
  let mockEmit: ReturnType<typeof vi.fn>;
  let mockTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();

    mockEmit = vi.fn().mockReturnValue(true);
    mockTo = vi.fn().mockReturnValue({ emit: mockEmit });
    vi.mocked(getIO).mockReturnValue({ to: mockTo } as any);

    emitter = new NotificationSocketEmitter();
  });

  it("uses the notification:created event name", () => {
    expect(NOTIFICATION_CREATED_EVENT).toBe("notification:created");
  });

  it("emits notification:created to user:<recipientId> with the toNotificationDTO payload", () => {
    const record = makeRoleChangedRecord();

    emitter.emitNotificationsCreated([record]);

    expect(mockTo).toHaveBeenCalledTimes(1);
    expect(mockTo).toHaveBeenCalledWith(`user:${RECIPIENT_A}`);
    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledWith("notification:created", toNotificationDTO(record));
  });

  it("does not leak recipientId or raw data in the payload (same DTO as the REST inbox)", () => {
    emitter.emitNotificationsCreated([makeAccessCreatedRecord()]);

    const payload = mockEmit.mock.calls[0]![1];
    expect(payload).not.toHaveProperty("recipientId");
    expect(payload).not.toHaveProperty("data");
    expect(payload).toMatchObject({
      eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      actor: { id: ACTOR_ID, name: "Alice Owner" },
      url: `/d/${DOCUMENT_ID}`,
    });
  });

  it("emits one event per record, each to its own recipient's room", () => {
    const first = makeRoleChangedRecord();
    const second = makeAccessCreatedRecord();

    emitter.emitNotificationsCreated([first, second]);

    expect(mockTo).toHaveBeenNthCalledWith(1, `user:${RECIPIENT_A}`);
    expect(mockTo).toHaveBeenNthCalledWith(2, `user:${RECIPIENT_B}`);
    expect(mockEmit).toHaveBeenNthCalledWith(1, "notification:created", toNotificationDTO(first));
    expect(mockEmit).toHaveBeenNthCalledWith(2, "notification:created", toNotificationDTO(second));
  });

  it("skips null entries (self-notifications that were never persisted)", () => {
    const record = makeRoleChangedRecord();

    emitter.emitNotificationsCreated([null, record, null]);

    expect(mockTo).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledTimes(1);
  });

  it("does nothing for an empty list", () => {
    emitter.emitNotificationsCreated([]);

    expect(getIO).not.toHaveBeenCalled();
    expect(mockEmit).not.toHaveBeenCalled();
  });

  it("a failed emission is logged and the remaining records are still attempted", () => {
    const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    const first = makeRoleChangedRecord();
    const second = makeAccessCreatedRecord();
    mockEmit
      .mockImplementationOnce(() => {
        throw new Error("Synchronous emit failure");
      })
      .mockReturnValueOnce(true);

    expect(() => emitter.emitNotificationsCreated([first, second])).not.toThrow();

    expect(mockEmit).toHaveBeenCalledTimes(2);
    expect(mockTo).toHaveBeenNthCalledWith(2, `user:${RECIPIENT_B}`);
    expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationId: first.id,
        recipientId: RECIPIENT_A,
        eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
      }),
      "Failed to emit notification:created event",
    );
  });

  it("a record whose DTO mapping fails is logged and does not stop the others", () => {
    const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    // Malformed persisted payload: toNotificationDTO throws AppError(500) for it
    const malformed = makeRoleChangedRecord({ data: { unexpected: true } });
    const valid = makeAccessCreatedRecord();

    expect(() => emitter.emitNotificationsCreated([malformed, valid])).not.toThrow();

    expect(mockEmit).toHaveBeenCalledTimes(1);
    expect(mockEmit).toHaveBeenCalledWith("notification:created", toNotificationDTO(valid));
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ notificationId: malformed.id }),
      "Failed to emit notification:created event",
    );
  });

  it("does not throw when Socket.IO is not initialized; every record is attempted and logged", () => {
    const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.mocked(getIO).mockImplementation(() => {
      throw new Error("Socket.IO has not been initialized. Call initSocketServer() first.");
    });

    expect(() =>
      emitter.emitNotificationsCreated([makeRoleChangedRecord(), makeAccessCreatedRecord()]),
    ).not.toThrow();

    expect(getIO).toHaveBeenCalledTimes(2);
    expect(mockEmit).not.toHaveBeenCalled();
    expect(loggerErrorSpy).toHaveBeenCalledTimes(2);
  });
});
