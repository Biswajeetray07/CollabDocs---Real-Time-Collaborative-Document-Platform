import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { notificationRepository } from "./notification.repository.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";

// NOTIF-02 over HTTP: internal notification validation failures are 500s, while every client
// input validation error keeps its 400 "Validation failed" response.
//
// Real: routes, authenticate, request validation middleware, controllers, MembershipService,
// NotificationService and the global error handler. Mocked: the Prisma client (user lookup and
// the transaction runner) and the membership, workspace and notification repositories.

const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("../memberships/membership.repository.js", () => ({
  MembershipRepository: vi.fn(),
  membershipRepository: {
    findMembership: vi.fn(),
    findWorkspaceMembers: vi.fn(),
    updateMembershipRole: vi.fn(),
    deleteMembership: vi.fn(),
    transferOwnership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
    lockMembershipForKeyShare: vi.fn(),
  },
}));

vi.mock("../workspace/workspace.repository.js", () => ({
  WorkspaceRepository: vi.fn(),
  workspaceRepository: {
    findById: vi.fn(),
  },
}));

vi.mock("./notification.repository.js", () => ({
  NotificationRepository: vi.fn(),
  notificationRepository: {
    createNotification: vi.fn(),
    listByRecipient: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockMemberRepo = vi.mocked(membershipRepository);
const mockWorkspaceRepo = vi.mocked(workspaceRepository);
const mockNotificationRepo = vi.mocked(notificationRepository);

const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const TARGET_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-11-11T10:00:00.000Z");

function membership(userId: string, role: WorkspaceRole) {
  return {
    id: `mem-${userId}`,
    workspaceId: WORKSPACE_ID,
    userId,
    role,
    createdAt: NOW,
    updatedAt: NOW,
    user: { id: userId, email: `${userId}@example.com`, name: `User ${userId}` },
  } as any;
}

describe("NOTIF-02 error classification over HTTP", () => {
  let server: http.Server;
  let baseUrl: string;
  let token: string;

  beforeAll(async () => {
    token = signAccessToken({ userId: OWNER_ID });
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
      id: OWNER_ID,
      email: "owner@example.com",
      name: "Owner",
      isEmailVerified: true,
      tokenVersion: 0,
      createdAt: NOW,
    });
  });

  function request(method: string, path: string, body?: unknown) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  // ===========================================================================
  // Internal validation → 500
  // ===========================================================================
  it("internal: a role change whose internally built notification fails validation returns 500 without details", async () => {
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(membership(OWNER_ID, WorkspaceRole.OWNER))
      .mockResolvedValueOnce(membership(TARGET_ID, WorkspaceRole.VIEWER));
    mockMemberRepo.updateMembershipRole.mockResolvedValue(
      membership(TARGET_ID, WorkspaceRole.EDITOR),
    );
    // Internal data that violates the notification payload schema (workspaceName min 1)
    mockWorkspaceRepo.findById.mockResolvedValue({
      id: WORKSPACE_ID,
      name: "",
      createdAt: NOW,
      updatedAt: NOW,
    } as any);

    const res = await request(
      "PATCH",
      `/api/workspaces/${WORKSPACE_ID}/members/${TARGET_ID}`,
      { role: WorkspaceRole.EDITOR },
    );
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: { message: "Failed to process notification", statusCode: 500 },
    });
    expect(body.error).not.toHaveProperty("details");
    expect(JSON.stringify(body)).not.toContain("workspaceName");
    // The notification was never persisted; the role change ran inside the aborted transaction
    expect(mockNotificationRepo.createNotification).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        check: "createNotificationInput",
        eventType: "WORKSPACE_ROLE_CHANGED",
        issues: expect.arrayContaining([
          expect.objectContaining({ path: ["data", "workspaceName"] }),
        ]),
      }),
      "Internal notification validation failed",
    );
    errorSpy.mockRestore();
  });

  // ===========================================================================
  // Client input validation → still 400
  // ===========================================================================
  function expectClientValidationError(
    res: Response,
    body: any,
    field: string,
  ): void {
    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.statusCode).toBe(400);
    expect(body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field })]),
    );
  }

  it("client: an invalid role-change body still returns 400 Validation failed", async () => {
    const res = await request(
      "PATCH",
      `/api/workspaces/${WORKSPACE_ID}/members/${TARGET_ID}`,
      { role: "SUPERUSER" },
    );

    expectClientValidationError(res, await res.json(), "role");
    expect(mockMemberRepo.findMembership).not.toHaveBeenCalled();
  });

  it("client: an invalid invitation email still returns 400 Validation failed", async () => {
    const res = await request(
      "POST",
      `/api/workspaces/${WORKSPACE_ID}/invitations`,
      { email: "not-an-email", role: WorkspaceRole.EDITOR },
    );

    expectClientValidationError(res, await res.json(), "email");
  });

  it("client: an invalid folder list parentFolderId query still returns 400 Validation failed", async () => {
    const res = await request(
      "GET",
      `/api/workspaces/${WORKSPACE_ID}/folders?parentFolderId=not-a-folder-id`,
    );

    expectClientValidationError(res, await res.json(), "parentFolderId");
  });

  it("client: an invalid document list folderId query still returns 400 Validation failed", async () => {
    const res = await request(
      "GET",
      `/api/workspaces/${WORKSPACE_ID}/documents?folderId=not-a-folder-id`,
    );

    expectClientValidationError(res, await res.json(), "folderId");
  });
});
