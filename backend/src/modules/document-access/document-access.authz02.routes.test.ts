import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentAccessRepository } from "./document-access.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { notificationService } from "../notifications/notification.service.js";

// AUTHZ-02 at the HTTP boundary: real route, strict validator, authenticate, controller,
// DocumentAccessService and error middleware. Only persistence and notifications are mocked.
const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("./document-access.repository.js", () => ({
  DocumentAccessRepository: vi.fn(),
  documentAccessRepository: {
    findByDocumentAndUser: vi.fn(),
    createAccess: vi.fn(),
    updateAccess: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  DocumentRepository: vi.fn(),
  documentRepository: { findById: vi.fn() },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  MembershipRepository: vi.fn(),
  membershipRepository: {
    findMembership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
  },
}));

vi.mock("../workspace/workspace.repository.js", () => ({
  WorkspaceRepository: vi.fn(),
  workspaceRepository: { findById: vi.fn() },
}));

vi.mock("../notifications/notification.service.js", () => ({
  NotificationService: vi.fn(),
  notificationService: { createNotification: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockWorkspaceRepo = vi.mocked(workspaceRepository);
const mockNotifService = vi.mocked(notificationService);

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const TARGET_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-10-01T09:00:00.000Z");

type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

function membership(userId: string, role: WsRole) {
  return {
    id: `mem-${userId}`,
    workspaceId: WORKSPACE_ID,
    userId,
    role,
    createdAt: NOW,
    updatedAt: NOW,
    user: { id: userId, email: `${userId}@example.com`, name: userId },
  } as any;
}

function override(userId: string, role: DocRole, sharedById: string | null = null) {
  return {
    id: `access-${userId}`,
    documentId: DOCUMENT_ID,
    userId,
    role,
    sharedById,
    createdAt: NOW,
    updatedAt: NOW,
  } as any;
}

/** Arrange actor/target memberships; neither user has a document override. */
function arrange(actorRole: WsRole, targetRole: WsRole) {
  mockMemberRepo.findMembership.mockImplementation(async (_ws: string, userId: string) =>
    userId === ACTOR_ID ? membership(ACTOR_ID, actorRole) : membership(TARGET_ID, targetRole),
  );
  mockMemberRepo.lockMembershipForUpdate.mockResolvedValue({ id: `mem-${TARGET_ID}` });
  mockDocRepo.findById.mockResolvedValue({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    folderId: null,
    name: "Plan",
    createdById: ACTOR_ID,
    createdAt: NOW,
    updatedAt: NOW,
  } as any);
  mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
  mockDocAccessRepo.createAccess.mockImplementation(
    async (_doc: string, userId: string, role: any, sharedByIdOrClient?: unknown) =>
      override(userId, role, typeof sharedByIdOrClient === "string" ? sharedByIdOrClient : null),
  );
  mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Engineering" } as any);
  mockNotifService.createNotification.mockResolvedValue(null as any);
}

let server: http.Server;
let baseUrl: string;

function share(role: DocRole) {
  return fetch(
    `${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access/${TARGET_ID}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ role }),
    },
  );
}

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address();
      if (typeof address === "object" && address !== null) {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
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
    id: ACTOR_ID,
    email: "actor@example.com",
    name: "Actor",
    isEmailVerified: true,
    createdAt: NOW,
    tokenVersion: 0,
  });
});

describe("Document sharing over HTTP — increase-only for non-admins (AUTHZ-02)", () => {
  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR granting %s to a workspace EDITOR gets 403 and nothing is written",
    async (role) => {
      arrange("EDITOR", "EDITOR");

      const res = await share(role);

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          message: "Document editors can only grant access that increases a member's permission",
          statusCode: 403,
        },
      });
      expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
      expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    },
  );

  it("workspace EDITOR granting COMMENTER to a workspace VIEWER gets 201 (created) with the actor as sharer", async () => {
    arrange("EDITOR", "VIEWER");

    const res = await share("COMMENTER");

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      documentId: DOCUMENT_ID,
      userId: TARGET_ID,
      role: "COMMENTER",
      sharedById: ACTOR_ID,
    });
    expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, TARGET_ID, fakeTx);
    expect(mockNotifService.createNotification).toHaveBeenCalledOnce();
  });

  it.each(["OWNER", "ADMIN"] as const)(
    "%s granting VIEWER to a workspace EDITOR (downgrade) gets 201 (created)",
    async (actorRole) => {
      arrange(actorRole, "EDITOR");

      const res = await share("VIEWER");

      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.data).toMatchObject({ userId: TARGET_ID, role: "VIEWER", sharedById: ACTOR_ID });
      expect(mockDocAccessRepo.createAccess).toHaveBeenCalledOnce();
    },
  );
});

describe("Document sharing over HTTP — status reflects the outcome (API-07)", () => {
  /** The target already has an override with `existingRole`; the actor has none. */
  function arrangeExistingOverride(existingRole: DocRole) {
    arrange("OWNER", "EDITOR");
    mockDocAccessRepo.findByDocumentAndUser.mockImplementation(
      async (_doc: string, userId: string) =>
        userId === TARGET_ID ? override(TARGET_ID, existingRole, "original-sharer") : null,
    );
    mockDocAccessRepo.updateAccess.mockImplementation(
      async (_doc: string, userId: string, role: any) => ({
        ...override(userId, role, "original-sharer"),
        lastModifiedById: ACTOR_ID,
      }),
    );
  }

  it("changing an existing override's role returns 200 (updated, not created)", async () => {
    arrangeExistingOverride("VIEWER");

    const res = await share("COMMENTER");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      userId: TARGET_ID,
      role: "COMMENTER",
      sharedById: "original-sharer",
      lastModifiedById: ACTOR_ID,
    });
    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledOnce();
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).toHaveBeenCalledOnce();
  });

  it("re-sending the same role returns 200 and writes and notifies nothing (no-op)", async () => {
    arrangeExistingOverride("COMMENTER");

    const res = await share("COMMENTER");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toMatchObject({ userId: TARGET_ID, role: "COMMENTER", sharedById: "original-sharer" });
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });
});
