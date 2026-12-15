import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { notificationRepository } from "./notification.repository.js";
import type { NotificationRecordWithActor } from "./notification.repository.js";
import { toNotificationDTO } from "./notification.dto.js";
import { NotificationEventType, WorkspaceRole } from "../../generated/prisma/client.js";

// NOTIF-01 over HTTP. Real route, authenticate, validator, controller, service, DTO mapping and
// error handler; mocked: the Prisma user lookup (authenticate) and the notification repository.

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
  };
  return { prisma: client, default: client };
});

vi.mock("./notification.repository.js", () => ({
  NotificationRepository: vi.fn(),
  notificationRepository: {
    listByRecipient: vi.fn(),
    countUnreadByRecipient: vi.fn(),
    findByIdAndRecipient: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    createNotification: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockRepo = vi.mocked(notificationRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const ACTOR_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

function roleChangedRecord(
  id: string,
  overrides: Partial<NotificationRecordWithActor> = {},
): NotificationRecordWithActor {
  return {
    id,
    eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
    recipientId: USER_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    documentId: null,
    data: {
      workspaceName: "Engineering",
      role: WorkspaceRole.ADMIN,
      previousRole: WorkspaceRole.EDITOR,
    },
    readAt: null,
    createdAt: new Date("2026-11-11T10:00:00.000Z"),
    actor: { id: ACTOR_ID, name: "Alice Owner" },
    ...overrides,
  };
}

describe("GET /api/notifications — NOTIF-01 malformed record isolation", () => {
  let server: http.Server;
  let baseUrl: string;
  let token: string;

  beforeAll(async () => {
    token = signAccessToken({ userId: USER_ID });
    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindUser.mockResolvedValue({
      id: USER_ID,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      tokenVersion: 0,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
  });

  it("returns 200 with the valid notification DTOs when the page contains a malformed record", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    const first = roleChangedRecord("00000000-0000-4000-8000-000000000101");
    const malformed = roleChangedRecord("00000000-0000-4000-8000-000000000102", {
      data: { unexpected: "value" },
    });
    const last = roleChangedRecord("00000000-0000-4000-8000-000000000103");
    mockRepo.listByRecipient.mockResolvedValue({
      items: [first, malformed, last],
      hasMore: false,
      nextCursor: null,
    });

    const res = await fetch(`${baseUrl}/api/notifications`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.items.map((item: { id: string }) => item.id)).toEqual([first.id, last.id]);
    expect(body.data.items).toEqual(
      JSON.parse(JSON.stringify([toNotificationDTO(first), toNotificationDTO(last)])),
    );
    expect(body.data.hasMore).toBe(false);
    expect(body.data.nextCursor).toBeNull();
    expect(mockRepo.listByRecipient).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ limit: 20, unreadOnly: false }),
      expect.anything(),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      { notificationId: malformed.id, eventType: malformed.eventType },
      "Skipping malformed notification record in notification list",
    );
    errorSpy.mockRestore();
  });
});

describe("Notification endpoints — NOTIF-02 error classification", () => {
  let server: http.Server;
  let baseUrl: string;
  let token: string;

  beforeAll(async () => {
    token = signAccessToken({ userId: USER_ID });
    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  function authenticatedUser(id: string) {
    return {
      id,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      tokenVersion: 0,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockFindUser.mockResolvedValue(authenticatedUser(USER_ID));
  });

  it.each([
    ["GET", "/api/notifications"],
    ["GET", "/api/notifications/unread-count"],
    ["PATCH", "/api/notifications/read-all"],
    ["PATCH", `/api/notifications/${"00000000-0000-4000-8000-000000000099"}/read`],
  ])(
    "internal: %s %s returns 500 without Zod details when the authenticated user's ID is not a valid UUID",
    async (method, path) => {
      const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      // The stored user ID (internal data) is not an RFC UUID; the request itself is valid
      mockFindUser.mockResolvedValue(authenticatedUser("legacy-user-id"));

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();

      expect(res.status).toBe(500);
      expect(body).toEqual({
        success: false,
        error: { message: "Failed to process notification", statusCode: 500 },
      });
      expect(body.error).not.toHaveProperty("details");
      expect(JSON.stringify(body)).not.toContain("recipientId");
      expect(mockRepo.listByRecipient).not.toHaveBeenCalled();
      expect(mockRepo.countUnreadByRecipient).not.toHaveBeenCalled();
      expect(mockRepo.markAllAsRead).not.toHaveBeenCalled();
      expect(mockRepo.markAsRead).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ check: "recipientId" }),
        "Internal notification validation failed",
      );
      errorSpy.mockRestore();
    },
  );

  it("client: GET /api/notifications?limit=0 still returns 400 Validation failed with details", async () => {
    const res = await fetch(`${baseUrl}/api/notifications?limit=0`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.statusCode).toBe(400);
    expect(body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "limit" })]),
    );
    expect(mockRepo.listByRecipient).not.toHaveBeenCalled();
  });

  it("client: PATCH /api/notifications/not-a-uuid/read still returns 400 Validation failed with details", async () => {
    const res = await fetch(`${baseUrl}/api/notifications/not-a-uuid/read`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.statusCode).toBe(400);
    expect(body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: "id" })]),
    );
    expect(mockRepo.markAsRead).not.toHaveBeenCalled();
  });
});
