import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZodError } from "zod";
import { NotificationService } from "./notification.service.js";
import {
  NotificationRepository,
  type NotificationRecordWithActor,
  type ListNotificationsRepositoryResult,
} from "./notification.repository.js";
import {
  NotificationEventType,
  DocumentRole,
  WorkspaceRole,
  type Notification,
  type Prisma,
} from "../../generated/prisma/client.js";
import type {
  CreateDocAccessOverrideCreatedInput,
  CreateWorkspaceRoleChangedInput,
  CreateWorkspaceInvitationReceivedInput,
  CreateNotificationInput,
} from "./notification.types.js";
import {
  encodeNotificationCursor,
  type ValidatedNotificationCursor,
} from "./notification.pagination.js";
import { BadRequestError, NotFoundError, ConflictError } from "../../errors/app.error.js";
import {
  MalformedNotificationRecordError,
  InternalNotificationValidationError,
  toNotificationDTO,
} from "./notification.dto.js";
import { logger } from "../../lib/logger.js";

/** NOTIF-02: internal validation failures reject with the dedicated 500 error, not a ZodError. */
async function expectInternalValidationError(promise: Promise<unknown>): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error("Expected the promise to reject");
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(InternalNotificationValidationError);
  expect(error).not.toBeInstanceOf(ZodError);
  expect(error).toMatchObject({ statusCode: 500, message: "Failed to process notification" });
}

/** The recipient-ID failure is logged with issue paths/codes only, never the ID value. */
function expectRecipientLogWithoutValue(
  errorSpy: { mock: { calls: unknown[][] } },
  invalidValue: string,
): void {
  expect(errorSpy.mock.calls).toContainEqual([
    {
      check: "recipientId",
      issues: [expect.objectContaining({ path: [], code: expect.any(String) })],
    },
    "Internal notification validation failed",
  ]);
  expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(invalidValue);
}

describe("NotificationService", () => {
  // Deterministic UUIDs
  const RECIPIENT_ID = "00000000-0000-4000-8000-000000000001";
  const ACTOR_ID = "00000000-0000-4000-8000-000000000002";
  const WORKSPACE_ID = "00000000-0000-4000-8000-000000000003";
  const DOCUMENT_ID = "00000000-0000-4000-8000-000000000004";
  const OTHER_RECIPIENT_ID = "00000000-0000-4000-8000-000000000005";
  const NOTIFICATION_ID = "00000000-0000-4000-8000-000000000010";
  const INVITATION_ID = "00000000-0000-4000-8000-000000000011";

  // Minimal mocked transaction client passed by reference
  const fakeTx = { _txBrand: "test-prisma-transaction-client" } as unknown as Prisma.TransactionClient;

  // Mock repository with spy functions
  let mockRepo: {
    createNotification: ReturnType<typeof vi.fn>;
    listByRecipient: ReturnType<typeof vi.fn>;
    countUnreadByRecipient: ReturnType<typeof vi.fn>;
    markAsRead: ReturnType<typeof vi.fn>;
    findByIdAndRecipient: ReturnType<typeof vi.fn>;
    markAllAsRead: ReturnType<typeof vi.fn>;
  };
  let service: NotificationService;

  function createFakeNotificationRecord(
    overrides: Partial<Notification> = {},
  ): Notification {
    return {
      id: "00000000-0000-4000-8000-000000000099",
      eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      recipientId: RECIPIENT_ID,
      actorId: ACTOR_ID,
      workspaceId: WORKSPACE_ID,
      documentId: DOCUMENT_ID,
      data: {
        documentTitle: "Design System Specs",
        workspaceName: "Engineering Team",
        role: DocumentRole.EDITOR,
      },
      readAt: null,
      createdAt: new Date("2026-10-26T12:00:00.000Z"),
      ...overrides,
    };
  }

  function createFakeNotificationRecordWithActor(
    overrides: Partial<NotificationRecordWithActor> = {},
  ): NotificationRecordWithActor {
    return {
      id: "00000000-0000-4000-8000-000000000099",
      eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      recipientId: RECIPIENT_ID,
      actorId: ACTOR_ID,
      workspaceId: WORKSPACE_ID,
      documentId: DOCUMENT_ID,
      data: {
        documentTitle: "Design System Specs",
        workspaceName: "Engineering Team",
        role: DocumentRole.EDITOR,
      },
      readAt: null,
      createdAt: new Date("2026-10-26T12:00:00.000Z"),
      actor: {
        id: ACTOR_ID,
        name: "Alice Designer",
      },
      ...overrides,
    };
  }

  function createFakeListRepoResult(
    overrides: Partial<ListNotificationsRepositoryResult> = {},
  ): ListNotificationsRepositoryResult {
    return {
      items: [createFakeNotificationRecordWithActor()],
      hasMore: false,
      nextCursor: null,
      ...overrides,
    };
  }

  const validDocAccessCreatedInput: CreateDocAccessOverrideCreatedInput = {
    eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
    recipientId: RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    documentId: DOCUMENT_ID,
    data: {
      documentTitle: "Design System Specs",
      workspaceName: "Engineering Team",
      role: DocumentRole.EDITOR,
    },
  };

  const validWorkspaceRoleChangedInput: CreateWorkspaceRoleChangedInput = {
    eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
    recipientId: OTHER_RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    data: {
      workspaceName: "Engineering Team",
      role: WorkspaceRole.ADMIN,
      previousRole: WorkspaceRole.EDITOR,
    },
  };

  const validWorkspaceInvitationReceivedInput: CreateWorkspaceInvitationReceivedInput = {
    eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
    recipientId: OTHER_RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    data: {
      invitationId: INVITATION_ID,
      workspaceName: "Engineering Team",
      role: WorkspaceRole.EDITOR,
    },
  };

  beforeEach(() => {
    vi.resetAllMocks();
    mockRepo = {
      createNotification: vi.fn(),
      listByRecipient: vi.fn(),
      countUnreadByRecipient: vi.fn(),
      markAsRead: vi.fn(),
      findByIdAndRecipient: vi.fn(),
      markAllAsRead: vi.fn(),
    };
    service = new NotificationService(mockRepo as unknown as NotificationRepository);
  });

  describe("createNotification()", () => {
    it("parses valid notification input and delegates to NotificationRepository.createNotification() using the exact transaction client", async () => {
      const fakeRecord = createFakeNotificationRecord();
      mockRepo.createNotification.mockResolvedValue(fakeRecord);

      const result = await service.createNotification(fakeTx, validDocAccessCreatedInput);

      expect(result).toBe(fakeRecord);
      expect(mockRepo.createNotification).toHaveBeenCalledTimes(1);
      expect(mockRepo.createNotification).toHaveBeenCalledWith(fakeTx, validDocAccessCreatedInput);
    });

    it("successfully creates WORKSPACE_INVITATION_RECEIVED notification using transaction client", async () => {
      const fakeRecord: Notification = {
        id: NOTIFICATION_ID,
        eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
        recipientId: OTHER_RECIPIENT_ID,
        actorId: ACTOR_ID,
        workspaceId: WORKSPACE_ID,
        documentId: null,
        data: {
          invitationId: INVITATION_ID,
          workspaceName: "Engineering Team",
          role: WorkspaceRole.EDITOR,
        },
        readAt: null,
        createdAt: new Date(),
      };
      mockRepo.createNotification.mockResolvedValue(fakeRecord);

      const result = await service.createNotification(fakeTx, validWorkspaceInvitationReceivedInput);

      expect(result).toBe(fakeRecord);
      expect(mockRepo.createNotification).toHaveBeenCalledTimes(1);
      expect(mockRepo.createNotification).toHaveBeenCalledWith(fakeTx, validWorkspaceInvitationReceivedInput);
    });

    it("returns null and does not call the repository when actorId === recipientId (self-notification suppression)", async () => {
      const selfNotificationInput: CreateDocAccessOverrideCreatedInput = {
        ...validDocAccessCreatedInput,
        recipientId: ACTOR_ID, // actorId === recipientId
      };

      const result = await service.createNotification(fakeTx, selfNotificationInput);

      expect(result).toBeNull();
      expect(mockRepo.createNotification).not.toHaveBeenCalled();
    });

    // NOTIF-02: creation input is built internally, so a schema failure is a 500, not a ZodError
    it("rejects invalid internal creation input (bad UUID) with InternalNotificationValidationError (500) and does not call the repository", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const invalidUuidInput = {
        ...validDocAccessCreatedInput,
        recipientId: "not-a-uuid",
      };

      await expectInternalValidationError(
        service.createNotification(fakeTx, invalidUuidInput as unknown as CreateNotificationInput),
      );

      expect(mockRepo.createNotification).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("rejects missing payload fields with InternalNotificationValidationError (500) and does not call the repository", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const missingPayloadFieldInput = {
        eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
        recipientId: RECIPIENT_ID,
        actorId: ACTOR_ID,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: {
          // Missing documentTitle and role
        },
      };

      await expectInternalValidationError(
        service.createNotification(fakeTx, missingPayloadFieldInput as unknown as CreateNotificationInput),
      );

      expect(mockRepo.createNotification).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("rejects a malformed payload (wrong types, unknown key) with InternalNotificationValidationError", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const malformedPayloadInput = {
        ...validWorkspaceRoleChangedInput,
        data: { workspaceName: 42, role: "SUPERUSER", previousRole: WorkspaceRole.EDITOR, extra: true },
      };

      await expectInternalValidationError(
        service.createNotification(fakeTx, malformedPayloadInput as unknown as CreateNotificationInput),
      );

      expect(mockRepo.createNotification).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it("logs the event type and issue paths/codes, never the payload values", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const input = {
        ...validDocAccessCreatedInput,
        recipientId: "secret-recipient-value",
        data: { ...validDocAccessCreatedInput.data, documentTitle: "", extraSecret: "do-not-log-me" },
      };

      await expectInternalValidationError(
        service.createNotification(fakeTx, input as unknown as CreateNotificationInput),
      );

      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [logObject, logMessage] = errorSpy.mock.calls[0] as unknown as [Record<string, any>, string];
      expect(logMessage).toBe("Internal notification validation failed");
      expect(logObject.check).toBe("createNotificationInput");
      expect(logObject.eventType).toBe(NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED);
      expect(logObject.issues.length).toBeGreaterThan(0);
      for (const issue of logObject.issues) {
        expect(Object.keys(issue).sort()).toEqual(["code", "path"]);
      }
      const paths = logObject.issues.map((issue: { path: unknown[] }) => issue.path.join("."));
      expect(paths).toEqual(expect.arrayContaining(["recipientId", "data.documentTitle"]));
      const serialized = JSON.stringify(errorSpy.mock.calls);
      expect(serialized).not.toContain("secret-recipient-value");
      expect(serialized).not.toContain("do-not-log-me");
      errorSpy.mockRestore();
    });

    it("validation failure is not reported as a client ZodError", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

      const error = await service
        .createNotification(fakeTx, { ...validDocAccessCreatedInput, recipientId: "x" } as unknown as CreateNotificationInput)
        .catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(ZodError);
      expect(error).toBeInstanceOf(InternalNotificationValidationError);
      expect(error).not.toHaveProperty("issues");
      errorSpy.mockRestore();
    });

    it("propagates repository errors directly to the caller", async () => {
      const dbError = new Error("Unique constraint violation or database connection lost");
      mockRepo.createNotification.mockRejectedValue(dbError);

      await expect(service.createNotification(fakeTx, validDocAccessCreatedInput)).rejects.toThrow(
        dbError,
      );
      expect(mockRepo.createNotification).toHaveBeenCalledTimes(1);
      expect(mockRepo.createNotification).toHaveBeenCalledWith(fakeTx, validDocAccessCreatedInput);
    });
  });

  describe("listNotifications()", () => {
    it("uses the default limit of 20 when options are omitted", async () => {
      mockRepo.listByRecipient.mockResolvedValue(createFakeListRepoResult());

      await service.listNotifications(RECIPIENT_ID);

      expect(mockRepo.listByRecipient).toHaveBeenCalledWith(
        RECIPIENT_ID,
        {
          limit: 20,
          cursor: undefined,
          unreadOnly: false,
        },
        expect.anything(),
      );
    });

    it("passes a custom valid limit to the repository", async () => {
      mockRepo.listByRecipient.mockResolvedValue(createFakeListRepoResult());

      await service.listNotifications(RECIPIENT_ID, { limit: 35 });

      expect(mockRepo.listByRecipient).toHaveBeenCalledWith(
        RECIPIENT_ID,
        {
          limit: 35,
          cursor: undefined,
          unreadOnly: false,
        },
        expect.anything(),
      );
    });

    it("decodes a valid cursor and passes the decoded cursor to listByRecipient()", async () => {
      mockRepo.listByRecipient.mockResolvedValue(createFakeListRepoResult());

      const cursorObj: ValidatedNotificationCursor = {
        createdAt: new Date("2026-10-26T12:34:56.789Z"),
        id: "00000000-0000-4000-8000-000000000010",
      };
      const encodedCursor = encodeNotificationCursor(cursorObj);

      await service.listNotifications(RECIPIENT_ID, { cursor: encodedCursor });

      expect(mockRepo.listByRecipient).toHaveBeenCalledWith(
        RECIPIENT_ID,
        {
          limit: 20,
          cursor: cursorObj,
          unreadOnly: false,
        },
        expect.anything(),
      );
    });

    it("passes unreadOnly: true and unreadOnly: false correctly", async () => {
      mockRepo.listByRecipient.mockResolvedValue(createFakeListRepoResult());

      await service.listNotifications(RECIPIENT_ID, { unreadOnly: true });
      expect(mockRepo.listByRecipient).toHaveBeenLastCalledWith(
        RECIPIENT_ID,
        expect.objectContaining({ unreadOnly: true }),
        expect.anything(),
      );

      await service.listNotifications(RECIPIENT_ID, { unreadOnly: false });
      expect(mockRepo.listByRecipient).toHaveBeenLastCalledWith(
        RECIPIENT_ID,
        expect.objectContaining({ unreadOnly: false }),
        expect.anything(),
      );
    });

    it("encodes the repository's nextCursor in the returned result", async () => {
      const nextCursorObj: ValidatedNotificationCursor = {
        createdAt: new Date("2026-10-26T10:00:00.000Z"),
        id: "00000000-0000-4000-8000-000000000020",
      };
      mockRepo.listByRecipient.mockResolvedValue(
        createFakeListRepoResult({
          hasMore: true,
          nextCursor: nextCursorObj,
        }),
      );

      const result = await service.listNotifications(RECIPIENT_ID);

      expect(result.nextCursor).toBe(encodeNotificationCursor(nextCursorObj));
      expect(result.hasMore).toBe(true);
    });

    it("returns nextCursor: null when the repository has no next cursor", async () => {
      mockRepo.listByRecipient.mockResolvedValue(
        createFakeListRepoResult({
          hasMore: false,
          nextCursor: null,
        }),
      );

      const result = await service.listNotifications(RECIPIENT_ID);

      expect(result.nextCursor).toBeNull();
      expect(result.hasMore).toBe(false);
    });

    it("preserves hasMore and maps returned records through the DTO mapper", async () => {
      const record = createFakeNotificationRecordWithActor({
        id: "notif-item-1",
        actor: { id: ACTOR_ID, name: "Alice Designer" },
      });
      mockRepo.listByRecipient.mockResolvedValue(
        createFakeListRepoResult({
          items: [record],
          hasMore: true,
        }),
      );

      const result = await service.listNotifications(RECIPIENT_ID);

      expect(result.hasMore).toBe(true);
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toEqual({
        id: "notif-item-1",
        eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
        title: "Document Access Granted",
        message: 'Alice Designer granted you EDITOR access to "Design System Specs".',
        actor: {
          id: ACTOR_ID,
          name: "Alice Designer",
        },
        resources: {
          workspaceId: WORKSPACE_ID,
          workspaceName: "Engineering Team",
          documentId: DOCUMENT_ID,
          documentTitle: "Design System Specs",
        },
        metadata: {
          role: DocumentRole.EDITOR,
        },
        url: `/d/${DOCUMENT_ID}`,
        readAt: null,
        createdAt: new Date("2026-10-26T12:00:00.000Z"),
      });
    });

    it("correctly maps WORKSPACE_INVITATION_RECEIVED notification to public DTO", async () => {
      const record: NotificationRecordWithActor = {
        id: NOTIFICATION_ID,
        eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
        recipientId: OTHER_RECIPIENT_ID,
        actorId: ACTOR_ID,
        workspaceId: WORKSPACE_ID,
        documentId: null,
        data: {
          invitationId: INVITATION_ID,
          workspaceName: "Engineering Team",
          role: WorkspaceRole.EDITOR,
        },
        readAt: null,
        createdAt: new Date("2026-10-26T12:00:00.000Z"),
        actor: {
          id: ACTOR_ID,
          name: "Alice Owner",
        },
      };
      mockRepo.listByRecipient.mockResolvedValue(
        createFakeListRepoResult({ items: [record], hasMore: false }),
      );

      const result = await service.listNotifications(OTHER_RECIPIENT_ID);

      expect(result.items[0]).toEqual({
        id: NOTIFICATION_ID,
        eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
        title: "Workspace Invitation Received",
        message: 'Alice Owner invited you to join "Engineering Team" as EDITOR.',
        actor: { id: ACTOR_ID, name: "Alice Owner" },
        resources: {
          workspaceId: WORKSPACE_ID,
          workspaceName: "Engineering Team",
          documentId: null,
          documentTitle: null,
        },
        metadata: {
          invitationId: INVITATION_ID,
          role: WorkspaceRole.EDITOR,
        },
        url: null,
        readAt: null,
        createdAt: new Date("2026-10-26T12:00:00.000Z"),
      });
    });

    it("rejects an invalid internal recipient UUID with InternalNotificationValidationError (500)", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      await expectInternalValidationError(service.listNotifications("not-a-valid-uuid"));
      expect(mockRepo.listByRecipient).not.toHaveBeenCalled();
      expectRecipientLogWithoutValue(errorSpy, "not-a-valid-uuid");
      errorSpy.mockRestore();
    });

    it("rejects limits below 1, above 50, non-integers, and non-number values", async () => {
      const invalidLimits = [0, -1, 51, 100, 1.5, "20" as unknown as number, NaN, null as unknown as number];

      for (const badLimit of invalidLimits) {
        await expect(
          service.listNotifications(RECIPIENT_ID, { limit: badLimit }),
        ).rejects.toThrow(BadRequestError);
        await expect(
          service.listNotifications(RECIPIENT_ID, { limit: badLimit }),
        ).rejects.toThrow("Limit must be an integer between 1 and 50");
      }

      expect(mockRepo.listByRecipient).not.toHaveBeenCalled();
    });

    it("rejects malformed cursors and non-boolean unreadOnly values", async () => {
      // Malformed cursor strings
      const invalidCursors = ["not-base64url!", "YWJj=", "{}", 12345 as unknown as string];
      for (const badCursor of invalidCursors) {
        await expect(
          service.listNotifications(RECIPIENT_ID, { cursor: badCursor }),
        ).rejects.toThrow(BadRequestError);
        await expect(
          service.listNotifications(RECIPIENT_ID, { cursor: badCursor }),
        ).rejects.toThrow("Invalid pagination cursor");
      }

      // Non-boolean unreadOnly
      const invalidUnreadOnly = [
        "true" as unknown as boolean,
        "false" as unknown as boolean,
        1 as unknown as boolean,
        null as unknown as boolean,
        {} as unknown as boolean,
      ];
      for (const badUnreadOnly of invalidUnreadOnly) {
        await expect(
          service.listNotifications(RECIPIENT_ID, { unreadOnly: badUnreadOnly }),
        ).rejects.toThrow(BadRequestError);
        await expect(
          service.listNotifications(RECIPIENT_ID, { unreadOnly: badUnreadOnly }),
        ).rejects.toThrow("Invalid unreadOnly filter: must be a boolean");
      }

      expect(mockRepo.listByRecipient).not.toHaveBeenCalled();
    });

    // ─── NOTIF-01: a malformed record must not break the page ─────────────
    describe("NOTIF-01: malformed records in a repository page", () => {
      it("skips a malformed record in the middle of the page and returns the valid DTOs in order", async () => {
        const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
        const first = createFakeNotificationRecordWithActor({
          id: "00000000-0000-4000-8000-000000000101",
        });
        const malformed = createFakeNotificationRecordWithActor({
          id: "00000000-0000-4000-8000-000000000102",
          data: { unexpected: "value" },
        });
        const last = createFakeNotificationRecordWithActor({
          id: "00000000-0000-4000-8000-000000000103",
          eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
          documentId: null,
          data: {
            workspaceName: "Engineering Team",
            role: WorkspaceRole.ADMIN,
            previousRole: WorkspaceRole.EDITOR,
          },
        });
        mockRepo.listByRecipient.mockResolvedValue(
          createFakeListRepoResult({ items: [first, malformed, last] }),
        );

        const result = await service.listNotifications(RECIPIENT_ID);

        expect(result.items.map((item) => item.id)).toEqual([first.id, last.id]);
        expect(result.items).toEqual([toNotificationDTO(first), toNotificationDTO(last)]);
        expect(errorSpy).toHaveBeenCalledWith(
          { notificationId: malformed.id, eventType: malformed.eventType },
          "Skipping malformed notification record in notification list",
        );
        errorSpy.mockRestore();
      });

      it("derives nextCursor and hasMore from the repository result, not from the filtered DTO list", async () => {
        const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
        // The malformed record is the LAST raw row: the repository's cursor points at it
        const valid = createFakeNotificationRecordWithActor({
          id: "00000000-0000-4000-8000-000000000201",
        });
        const malformedLast = createFakeNotificationRecordWithActor({
          id: "00000000-0000-4000-8000-000000000202",
          createdAt: new Date("2026-10-26T11:00:00.000Z"),
          data: null,
        });
        const repoCursor: ValidatedNotificationCursor = {
          createdAt: malformedLast.createdAt,
          id: malformedLast.id,
        };
        mockRepo.listByRecipient.mockResolvedValue(
          createFakeListRepoResult({
            items: [valid, malformedLast],
            hasMore: true,
            nextCursor: repoCursor,
          }),
        );

        const result = await service.listNotifications(RECIPIENT_ID, { limit: 2 });

        expect(result.items.map((item) => item.id)).toEqual([valid.id]);
        expect(result.hasMore).toBe(true);
        expect(result.nextCursor).toBe(encodeNotificationCursor(repoCursor));
        errorSpy.mockRestore();
      });

      it("returns an empty page (keeping the cursor) when every record is malformed", async () => {
        const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
        const repoCursor: ValidatedNotificationCursor = {
          createdAt: new Date("2026-10-26T09:00:00.000Z"),
          id: "00000000-0000-4000-8000-000000000302",
        };
        mockRepo.listByRecipient.mockResolvedValue(
          createFakeListRepoResult({
            items: [
              createFakeNotificationRecordWithActor({ id: "00000000-0000-4000-8000-000000000301", data: {} }),
              createFakeNotificationRecordWithActor({
                id: "00000000-0000-4000-8000-000000000302",
                eventType: "SOMETHING_NEW" as NotificationEventType,
              }),
            ],
            hasMore: true,
            nextCursor: repoCursor,
          }),
        );

        const result = await service.listNotifications(RECIPIENT_ID, { limit: 2 });

        expect(result.items).toEqual([]);
        expect(result.hasMore).toBe(true);
        expect(result.nextCursor).toBe(encodeNotificationCursor(repoCursor));
        errorSpy.mockRestore();
      });
    });

    it("propagates repository errors", async () => {
      const repoError = new Error("Database query timeout");
      mockRepo.listByRecipient.mockRejectedValue(repoError);

      await expect(service.listNotifications(RECIPIENT_ID)).rejects.toThrow(repoError);
    });
  });

  describe("getUnreadCount()", () => {
    it("returns { unreadCount: 0 } when the repository returns zero", async () => {
      mockRepo.countUnreadByRecipient.mockResolvedValue(0);

      const result = await service.getUnreadCount(RECIPIENT_ID);

      expect(result).toEqual({ unreadCount: 0 });
      expect(mockRepo.countUnreadByRecipient).toHaveBeenCalledWith(RECIPIENT_ID, expect.anything());
    });

    it("returns a positive unread count correctly", async () => {
      mockRepo.countUnreadByRecipient.mockResolvedValue(12);

      const result = await service.getUnreadCount(RECIPIENT_ID);

      expect(result).toEqual({ unreadCount: 12 });
      expect(mockRepo.countUnreadByRecipient).toHaveBeenCalledWith(RECIPIENT_ID, expect.anything());
    });

    it("rejects an invalid internal recipient UUID with InternalNotificationValidationError (500)", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      await expectInternalValidationError(service.getUnreadCount("invalid-uuid"));
      expect(mockRepo.countUnreadByRecipient).not.toHaveBeenCalled();
      expectRecipientLogWithoutValue(errorSpy, "invalid-uuid");
      errorSpy.mockRestore();
    });

    it("propagates repository errors", async () => {
      const repoError = new Error("Database query failed");
      mockRepo.countUnreadByRecipient.mockRejectedValue(repoError);

      await expect(service.getUnreadCount(RECIPIENT_ID)).rejects.toThrow(repoError);
    });
  });

  describe("markAsRead()", () => {
    it("successfully marks an unread notification as read and returns mapped DTO", async () => {
      const readAt = new Date("2026-10-26T14:30:00.000Z");
      const readRecord = createFakeNotificationRecordWithActor({ readAt, id: NOTIFICATION_ID });

      mockRepo.markAsRead.mockResolvedValue({ count: 1 });
      mockRepo.findByIdAndRecipient.mockResolvedValue(readRecord);

      const result = await service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);

      expect(mockRepo.markAsRead).toHaveBeenCalledWith(
        RECIPIENT_ID,
        NOTIFICATION_ID,
        undefined,
        expect.anything(),
      );
      expect(mockRepo.findByIdAndRecipient).toHaveBeenCalledWith(
        RECIPIENT_ID,
        NOTIFICATION_ID,
        expect.anything(),
      );
      expect(result.readAt).toEqual(readAt);
      expect(result.id).toBe(NOTIFICATION_ID);
      expect(result.title).toBe("Document Access Granted");
    });

    it("returns expected result when notification is already read (idempotency)", async () => {
      const previousReadAt = new Date("2026-10-20T09:00:00.000Z");
      const alreadyReadRecord = createFakeNotificationRecordWithActor({
        id: NOTIFICATION_ID,
        readAt: previousReadAt,
      });

      mockRepo.markAsRead.mockResolvedValue({ count: 0 });
      mockRepo.findByIdAndRecipient.mockResolvedValue(alreadyReadRecord);

      const result = await service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);

      expect(mockRepo.markAsRead).toHaveBeenCalledTimes(1);
      expect(mockRepo.findByIdAndRecipient).toHaveBeenCalledTimes(1);
      expect(result.readAt).toEqual(previousReadAt);
    });

    // NOTIF-01 leaves the single-record endpoint unchanged: a malformed record is still a 500
    it("NOTIF-01: still rejects with the existing 500 error for a malformed individual notification", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const malformedReadRecord = createFakeNotificationRecordWithActor({
        id: NOTIFICATION_ID,
        readAt: new Date("2026-10-26T14:30:00.000Z"),
        data: { unexpected: "value" },
      });
      mockRepo.markAsRead.mockResolvedValue({ count: 1 });
      mockRepo.findByIdAndRecipient.mockResolvedValue(malformedReadRecord);

      const promise = service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);

      await expect(promise).rejects.toBeInstanceOf(MalformedNotificationRecordError);
      await expect(promise).rejects.toMatchObject({
        statusCode: 500,
        message: "Failed to process notification record",
      });
      errorSpy.mockRestore();
    });

    it("rejects an invalid internal recipient UUID with InternalNotificationValidationError (500)", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      await expectInternalValidationError(
        service.markAsRead("invalid-recipient-uuid", NOTIFICATION_ID),
      );
      expect(mockRepo.markAsRead).not.toHaveBeenCalled();
      expect(mockRepo.findByIdAndRecipient).not.toHaveBeenCalled();
      expectRecipientLogWithoutValue(errorSpy, "invalid-recipient-uuid");
      errorSpy.mockRestore();
    });

    // NOTIF-02: notificationId comes from the route parameter (client input) — unchanged ZodError
    it("rejects an invalid notification UUID", async () => {
      await expect(service.markAsRead(RECIPIENT_ID, "invalid-notification-uuid")).rejects.toThrow(
        ZodError,
      );
      expect(mockRepo.markAsRead).not.toHaveBeenCalled();
      expect(mockRepo.findByIdAndRecipient).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when notification does not exist or does not belong to recipient", async () => {
      mockRepo.markAsRead.mockResolvedValue({ count: 0 });
      mockRepo.findByIdAndRecipient.mockResolvedValue(null);

      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
        NotFoundError,
      );
      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
        "Notification not found",
      );
    });

    it("throws NotFoundError if record disappears immediately after atomic update", async () => {
      mockRepo.markAsRead.mockResolvedValue({ count: 1 });
      mockRepo.findByIdAndRecipient.mockResolvedValue(null);

      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
        NotFoundError,
      );
      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
        "Notification not found",
      );
    });

    it("propagates unexpected repository errors from markAsRead", async () => {
      const repoError = new Error("Database connection dropped");
      mockRepo.markAsRead.mockRejectedValue(repoError);

      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(repoError);
    });

    it("propagates unexpected repository errors from findByIdAndRecipient", async () => {
      const repoError = new Error("Database query failed during lookup");
      mockRepo.markAsRead.mockResolvedValue({ count: 1 });
      mockRepo.findByIdAndRecipient.mockRejectedValue(repoError);

      await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(repoError);
    });

    describe("Concurrency and retry behavior", () => {
      it("succeeds when initial update count is 0, initial lookup shows unread, and retry update succeeds", async () => {
        const unreadRecord = createFakeNotificationRecordWithActor({ id: NOTIFICATION_ID, readAt: null });
        const readAt = new Date("2026-10-26T15:00:00.000Z");
        const updatedRecord = createFakeNotificationRecordWithActor({ id: NOTIFICATION_ID, readAt });

        mockRepo.markAsRead
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 1 });

        mockRepo.findByIdAndRecipient
          .mockResolvedValueOnce(unreadRecord)
          .mockResolvedValueOnce(updatedRecord);

        const result = await service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);

        expect(mockRepo.markAsRead).toHaveBeenCalledTimes(2);
        expect(mockRepo.findByIdAndRecipient).toHaveBeenCalledTimes(2);
        expect(result.readAt).toEqual(readAt);
      });

      it("succeeds when retry update count is 0 but final recheck shows notification was marked read concurrently", async () => {
        const unreadRecord = createFakeNotificationRecordWithActor({ id: NOTIFICATION_ID, readAt: null });
        const concurrentReadAt = new Date("2026-10-26T15:05:00.000Z");
        const concurrentlyReadRecord = createFakeNotificationRecordWithActor({
          id: NOTIFICATION_ID,
          readAt: concurrentReadAt,
        });

        mockRepo.markAsRead
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 0 });

        mockRepo.findByIdAndRecipient
          .mockResolvedValueOnce(unreadRecord)
          .mockResolvedValueOnce(concurrentlyReadRecord);

        const result = await service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);

        expect(mockRepo.markAsRead).toHaveBeenCalledTimes(2);
        expect(mockRepo.findByIdAndRecipient).toHaveBeenCalledTimes(2);
        expect(result.readAt).toEqual(concurrentReadAt);
      });

      it("throws ConflictError when state cannot be resolved after retry", async () => {
        const unreadRecord = createFakeNotificationRecordWithActor({ id: NOTIFICATION_ID, readAt: null });

        mockRepo.markAsRead.mockResolvedValue({ count: 0 });
        mockRepo.findByIdAndRecipient.mockResolvedValue(unreadRecord);

        try {
          await service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID);
          expect.fail("Expected service.markAsRead to throw ConflictError");
        } catch (err) {
          expect(err).toBeInstanceOf(ConflictError);
          expect((err as ConflictError).message).toBe(
            "Concurrent notification state change, please retry",
          );
        }

        expect(mockRepo.markAsRead).toHaveBeenCalledTimes(2);
        expect(mockRepo.findByIdAndRecipient).toHaveBeenCalledTimes(2);
      });

      it("throws ConflictError if fetched record still has readAt === null after count === 1", async () => {
        const anomalyRecord = createFakeNotificationRecordWithActor({ id: NOTIFICATION_ID, readAt: null });
        mockRepo.markAsRead.mockResolvedValue({ count: 1 });
        mockRepo.findByIdAndRecipient.mockResolvedValue(anomalyRecord);

        await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
          ConflictError,
        );
        await expect(service.markAsRead(RECIPIENT_ID, NOTIFICATION_ID)).rejects.toThrow(
          "Concurrent notification state change, please retry",
        );
      });
    });
  });

  describe("markAllAsRead()", () => {
    it("successfully marks all unread notifications as read and returns updatedCount", async () => {
      mockRepo.markAllAsRead.mockResolvedValue({ count: 5 });

      const result = await service.markAllAsRead(RECIPIENT_ID);

      expect(mockRepo.markAllAsRead).toHaveBeenCalledWith(
        RECIPIENT_ID,
        undefined,
        expect.anything(),
      );
      expect(result).toEqual({ updatedCount: 5 });
    });

    it("returns updatedCount: 0 when no unread notifications exist", async () => {
      mockRepo.markAllAsRead.mockResolvedValue({ count: 0 });

      const result = await service.markAllAsRead(RECIPIENT_ID);

      expect(result).toEqual({ updatedCount: 0 });
    });

    it("rejects an invalid internal recipient UUID with InternalNotificationValidationError (500)", async () => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      await expectInternalValidationError(service.markAllAsRead("invalid-uuid"));
      expect(mockRepo.markAllAsRead).not.toHaveBeenCalled();
      expectRecipientLogWithoutValue(errorSpy, "invalid-uuid");
      errorSpy.mockRestore();
    });

    it("propagates repository errors", async () => {
      const repoError = new Error("Database transaction aborted");
      mockRepo.markAllAsRead.mockRejectedValue(repoError);

      await expect(service.markAllAsRead(RECIPIENT_ID)).rejects.toThrow(repoError);
    });
  });
});
