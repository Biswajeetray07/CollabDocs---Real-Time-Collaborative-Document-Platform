import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  toNotificationDTO,
  toNotificationListDTO,
  MalformedNotificationRecordError,
} from "./notification.dto.js";
import type { NotificationRecordWithActor } from "./notification.repository.js";
import { AppError } from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";
import {
  NotificationEventType,
  DocumentRole,
  WorkspaceRole,
} from "../../generated/prisma/client.js";

// NOTIF-01: one record that cannot be mapped must not fail the whole notification list.

const ACTOR_ID = "00000000-0000-4000-8000-000000000002";
const RECIPIENT_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "33333333-3333-4333-8333-333333333333";
const INVITATION_ID = "44444444-4444-4444-8444-444444444444";
const THREAD_ID = "55555555-5555-4555-8555-555555555555";
const REPLY_ID = "66666666-6666-4666-8666-666666666666";
const CREATED_AT = new Date("2026-11-11T10:00:00.000Z");

let idSeq = 0;
function nextId(): string {
  idSeq += 1;
  return `00000000-0000-4000-8000-${String(idSeq).padStart(12, "0")}`;
}

function baseRecord(
  eventType: NotificationEventType,
  data: unknown,
  overrides: Partial<NotificationRecordWithActor> = {},
): NotificationRecordWithActor {
  return {
    id: nextId(),
    eventType,
    recipientId: RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    documentId: null,
    data: data as NotificationRecordWithActor["data"],
    readAt: null,
    createdAt: CREATED_AT,
    actor: { id: ACTOR_ID, name: "Alice Owner" },
    ...overrides,
  };
}

/** One valid record per supported event type. */
const validRecordFactories: Record<NotificationEventType, () => NotificationRecordWithActor> = {
  DOCUMENT_ACCESS_OVERRIDE_CREATED: () =>
    baseRecord(
      NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      { documentTitle: "Roadmap", workspaceName: "Engineering", role: DocumentRole.EDITOR },
      { documentId: DOCUMENT_ID },
    ),
  DOCUMENT_ACCESS_OVERRIDE_CHANGED: () =>
    baseRecord(
      NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED,
      {
        documentTitle: "Roadmap",
        workspaceName: "Engineering",
        role: DocumentRole.EDITOR,
        previousRole: DocumentRole.VIEWER,
      },
      { documentId: DOCUMENT_ID },
    ),
  DOCUMENT_ACCESS_OVERRIDE_REMOVED: () =>
    baseRecord(
      NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_REMOVED,
      {
        documentTitle: "Roadmap",
        workspaceName: "Engineering",
        previousOverrideRole: DocumentRole.EDITOR,
        resultingInheritedRole: WorkspaceRole.VIEWER,
      },
      { documentId: DOCUMENT_ID },
    ),
  WORKSPACE_ROLE_CHANGED: () =>
    baseRecord(NotificationEventType.WORKSPACE_ROLE_CHANGED, {
      workspaceName: "Engineering",
      role: WorkspaceRole.ADMIN,
      previousRole: WorkspaceRole.EDITOR,
    }),
  WORKSPACE_INVITATION_RECEIVED: () =>
    baseRecord(NotificationEventType.WORKSPACE_INVITATION_RECEIVED, {
      invitationId: INVITATION_ID,
      workspaceName: "Engineering",
      role: WorkspaceRole.EDITOR,
    }),
  COMMENT_REPLIED: () =>
    baseRecord(
      NotificationEventType.COMMENT_REPLIED,
      {
        documentTitle: "Roadmap",
        workspaceName: "Engineering",
        threadId: THREAD_ID,
        commentId: REPLY_ID,
        excerpt: "Agreed, let's ship it",
      },
      { documentId: DOCUMENT_ID },
    ),
  PRD_REVIEW_REQUESTED: () =>
    baseRecord(
      NotificationEventType.PRD_REVIEW_REQUESTED,
      { documentTitle: "Checkout PRD", workspaceName: "Engineering" },
      { documentId: DOCUMENT_ID },
    ),
  PRD_APPROVED: () =>
    baseRecord(
      NotificationEventType.PRD_APPROVED,
      { documentTitle: "Checkout PRD", workspaceName: "Engineering" },
      { documentId: DOCUMENT_ID },
    ),
  BLOG_PUBLISH_REQUESTED: () =>
    baseRecord(
      NotificationEventType.BLOG_PUBLISH_REQUESTED,
      { documentTitle: "Launch post", workspaceName: "Engineering" },
      { documentId: DOCUMENT_ID },
    ),
  BLOG_PUBLISHED: () =>
    baseRecord(
      NotificationEventType.BLOG_PUBLISHED,
      { documentTitle: "Launch post", workspaceName: "Engineering" },
      { documentId: DOCUMENT_ID },
    ),
};

describe("PRD and blog post notification mapping", () => {
  it.each([
    ["PRD_REVIEW_REQUESTED", "Checkout PRD", 'Alice Owner asked you to review "Checkout PRD".'],
    ["PRD_APPROVED", "Checkout PRD", 'Alice Owner approved "Checkout PRD".'],
    ["BLOG_PUBLISH_REQUESTED", "Launch post", 'Alice Owner asked you to publish "Launch post".'],
    ["BLOG_PUBLISHED", "Launch post", 'Alice Owner published "Launch post".'],
  ] as const)("%s names the document and links to it", (eventType, documentTitle, message) => {
    expect(toNotificationDTO(validRecordFactories[eventType]())).toMatchObject({
      eventType,
      message,
      resources: { documentId: DOCUMENT_ID, documentTitle },
      metadata: {},
      url: `/d/${DOCUMENT_ID}`,
    });
  });
});

describe("COMMENT_REPLIED mapping", () => {
  it("maps to the document's resources, the thread and the excerpt", () => {
    const dto = toNotificationDTO(validRecordFactories.COMMENT_REPLIED());

    expect(dto).toMatchObject({
      eventType: "COMMENT_REPLIED",
      title: "New Reply",
      message: 'Alice Owner replied in "Roadmap": Agreed, let\'s ship it',
      actor: { id: ACTOR_ID, name: "Alice Owner" },
      resources: {
        workspaceId: WORKSPACE_ID,
        workspaceName: "Engineering",
        documentId: DOCUMENT_ID,
        documentTitle: "Roadmap",
      },
      metadata: { threadId: THREAD_ID, commentId: REPLY_ID, excerpt: "Agreed, let's ship it" },
      url: `/d/${DOCUMENT_ID}`,
    });
  });
});

const ALL_EVENT_TYPES = Object.values(NotificationEventType);

/** A record of the given type whose `data` fails its schema (missing field + unknown key). */
function malformedRecord(
  eventType: NotificationEventType = NotificationEventType.WORKSPACE_ROLE_CHANGED,
): NotificationRecordWithActor {
  return baseRecord(eventType, { unexpected: "value" });
}

function unknownEventTypeRecord(): NotificationRecordWithActor {
  return baseRecord("SOMETHING_NEW" as NotificationEventType, {});
}

describe("notification DTO mapping (NOTIF-01)", () => {
  /** The logger.error spy installed for the current test. */
  const loggerErrorSpy = () => vi.mocked(logger.error);

  beforeEach(() => {
    vi.spyOn(logger, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ===========================================================================
  // toNotificationDTO — single record behavior is unchanged
  // ===========================================================================
  describe("toNotificationDTO()", () => {
    it.each(ALL_EVENT_TYPES)("maps a valid %s record", (eventType) => {
      const record = validRecordFactories[eventType]();

      const dto = toNotificationDTO(record);

      expect(dto.id).toBe(record.id);
      expect(dto.eventType).toBe(eventType);
      expect(dto.actor).toEqual({ id: ACTOR_ID, name: "Alice Owner" });
      expect(dto.resources.workspaceId).toBe(WORKSPACE_ID);
      expect(dto.resources.workspaceName).toBe("Engineering");
      expect(dto.readAt).toBeNull();
      expect(dto.createdAt).toBe(CREATED_AT);
      expect(dto).not.toHaveProperty("recipientId");
      expect(dto).not.toHaveProperty("data");
    });

    it.each(ALL_EVENT_TYPES)(
      "throws MalformedNotificationRecordError (500, original message) for a malformed %s payload",
      (eventType) => {
        const record = malformedRecord(eventType);

        let thrown: unknown;
        try {
          toNotificationDTO(record);
        } catch (error) {
          thrown = error;
        }

        expect(thrown).toBeInstanceOf(MalformedNotificationRecordError);
        expect(thrown).toBeInstanceOf(AppError);
        expect((thrown as AppError).statusCode).toBe(500);
        expect((thrown as AppError).message).toBe("Failed to process notification record");
      },
    );

    it("logs malformed payload details (ID, event type, issue paths/codes) without payload contents", () => {
      const record = baseRecord(NotificationEventType.WORKSPACE_ROLE_CHANGED, {
        workspaceName: "Engineering",
        role: WorkspaceRole.ADMIN,
        previousRole: WorkspaceRole.EDITOR,
        secretExtra: "do-not-log-me",
      });

      expect(() => toNotificationDTO(record)).toThrow(MalformedNotificationRecordError);

      expect(loggerErrorSpy()).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationId: record.id,
          eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
          issues: expect.arrayContaining([
            expect.objectContaining({ code: expect.any(String), path: expect.any(Array) }),
          ]),
        }),
        "Malformed notification payload detected in database record",
      );
      expect(JSON.stringify(loggerErrorSpy().mock.calls)).not.toContain("do-not-log-me");
    });

    it("throws MalformedNotificationRecordError for an unknown eventType", () => {
      expect(() => toNotificationDTO(unknownEventTypeRecord())).toThrow(
        MalformedNotificationRecordError,
      );
      expect(loggerErrorSpy()).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "SOMETHING_NEW" }),
        "Unknown notification eventType detected in database record",
      );
    });

    it("throws for a JSON null payload", () => {
      const record = baseRecord(NotificationEventType.WORKSPACE_ROLE_CHANGED, null);

      expect(() => toNotificationDTO(record)).toThrow(MalformedNotificationRecordError);
    });

    it("deleted actor (actorId and actor null) maps to 'Former member' with a null actor id", () => {
      const record = validRecordFactories.WORKSPACE_ROLE_CHANGED();
      const dto = toNotificationDTO({ ...record, actorId: null, actor: null });

      expect(dto.actor).toEqual({ id: null, name: "Former member" });
      expect(dto.message).toContain("Former member");
    });

    it("an actor with an empty name maps to 'Former member'", () => {
      const record = validRecordFactories.WORKSPACE_ROLE_CHANGED();
      const dto = toNotificationDTO({ ...record, actor: { id: ACTOR_ID, name: "  " } });

      expect(dto.actor).toEqual({ id: ACTOR_ID, name: "Former member" });
    });

    it("deleted document keeps the snapshot title and has no url", () => {
      const record = validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_CREATED();
      const dto = toNotificationDTO({ ...record, documentId: null });

      expect(dto.url).toBeNull();
      expect(dto.resources).toEqual({
        workspaceId: WORKSPACE_ID,
        workspaceName: "Engineering",
        documentId: null,
        documentTitle: "Roadmap",
      });
    });

    it("deleted workspace keeps the snapshot names and has no url", () => {
      const record = validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_CHANGED();
      const dto = toNotificationDTO({ ...record, workspaceId: null });

      expect(dto.url).toBeNull();
      expect(dto.resources.workspaceId).toBeNull();
      expect(dto.resources.workspaceName).toBe("Engineering");
    });

    it("a document notification with both references present links to the document", () => {
      const dto = toNotificationDTO(validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_REMOVED());

      expect(dto.url).toBe(`/d/${DOCUMENT_ID}`);
    });
  });

  // ===========================================================================
  // toNotificationListDTO — malformed records are isolated
  // ===========================================================================
  describe("toNotificationListDTO()", () => {
    it("valid, malformed, valid returns the two valid DTOs in their original order", () => {
      const first = validRecordFactories.WORKSPACE_ROLE_CHANGED();
      const bad = malformedRecord();
      const last = validRecordFactories.WORKSPACE_INVITATION_RECEIVED();

      const items = toNotificationListDTO([first, bad, last]);

      expect(items.map((item) => item.id)).toEqual([first.id, last.id]);
      expect(items).toEqual([toNotificationDTO(first), toNotificationDTO(last)]);
    });

    it("logs each skipped record with its notification ID and event type", () => {
      const bad = malformedRecord(NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED);

      toNotificationListDTO([validRecordFactories.WORKSPACE_ROLE_CHANGED(), bad]);

      expect(loggerErrorSpy()).toHaveBeenCalledWith(
        {
          notificationId: bad.id,
          eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED,
        },
        "Skipping malformed notification record in notification list",
      );
    });

    it("skips and logs unknown event types", () => {
      const valid = validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_CREATED();
      const unknown = unknownEventTypeRecord();

      const items = toNotificationListDTO([unknown, valid]);

      expect(items.map((item) => item.id)).toEqual([valid.id]);
      expect(loggerErrorSpy()).toHaveBeenCalledWith(
        { notificationId: unknown.id, eventType: "SOMETHING_NEW" },
        "Skipping malformed notification record in notification list",
      );
    });

    it("multiple malformed records do not prevent subsequent valid records from being mapped", () => {
      const a = validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_CREATED();
      const b = validRecordFactories.DOCUMENT_ACCESS_OVERRIDE_REMOVED();
      const c = validRecordFactories.WORKSPACE_ROLE_CHANGED();

      const items = toNotificationListDTO([
        malformedRecord(),
        a,
        malformedRecord(NotificationEventType.WORKSPACE_INVITATION_RECEIVED),
        unknownEventTypeRecord(),
        b,
        malformedRecord(NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED),
        c,
      ]);

      expect(items.map((item) => item.id)).toEqual([a.id, b.id, c.id]);
    });

    it("an entirely malformed collection returns an empty array", () => {
      const items = toNotificationListDTO([
        malformedRecord(),
        unknownEventTypeRecord(),
        malformedRecord(NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED),
      ]);

      expect(items).toEqual([]);
    });

    it("an empty collection returns an empty array", () => {
      expect(toNotificationListDTO([])).toEqual([]);
    });

    it.each(ALL_EVENT_TYPES)(
      "maps a valid %s record and skips a malformed one of the same type",
      (eventType) => {
        const valid = validRecordFactories[eventType]();
        const bad = malformedRecord(eventType);

        const items = toNotificationListDTO([bad, valid]);

        expect(items).toEqual([toNotificationDTO(valid)]);
      },
    );

    it("rethrows unexpected errors (e.g. a TypeError during property access) instead of swallowing them", () => {
      const valid = validRecordFactories.WORKSPACE_ROLE_CHANGED();
      const broken = validRecordFactories.WORKSPACE_ROLE_CHANGED();
      Object.defineProperty(broken, "data", {
        get() {
          throw new TypeError("Cannot read properties of undefined");
        },
      });

      expect(() => toNotificationListDTO([valid, broken])).toThrow(TypeError);
      expect(loggerErrorSpy()).not.toHaveBeenCalledWith(
        expect.anything(),
        "Skipping malformed notification record in notification list",
      );
    });
  });
});
