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

// API-06 at the HTTP boundary: real routes, validator, authenticate, controller,
// DocumentAccessService (resolver) and error middleware. Only persistence and
// notifications are mocked.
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
    findByDocumentId: vi.fn(),
    createAccess: vi.fn(),
    updateAccess: vi.fn(),
    deleteAccess: vi.fn(),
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
    findWorkspaceMembers: vi.fn(),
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
const OWNER_ID = "00000000-0000-4000-8000-000000000003";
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
    user: { id: userId, email: `${userId}@example.com`, name: `Name ${userId}` },
  } as any;
}

function override(userId: string, role: DocRole) {
  return {
    id: `access-${userId}`,
    documentId: DOCUMENT_ID,
    userId,
    role,
    sharedById: OWNER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  } as any;
}

/**
 * Actor at `actorRole` (optionally with an override on the document), the target as a
 * workspace VIEWER with a COMMENTER override, and an OWNER with a dormant VIEWER override.
 */
function arrange(actorRole: WsRole | null, actorOverride: DocRole | null = null) {
  const roles: Record<string, WsRole> = { [OWNER_ID]: "OWNER", [TARGET_ID]: "VIEWER" };
  if (actorRole) roles[ACTOR_ID] = actorRole;

  mockMemberRepo.findMembership.mockImplementation(async (_ws: string, userId: string) =>
    roles[userId] ? membership(userId, roles[userId]!) : null,
  );
  mockMemberRepo.lockMembershipForUpdate.mockResolvedValue({ id: "mem-lock" });
  mockMemberRepo.findWorkspaceMembers.mockResolvedValue([
    membership(OWNER_ID, "OWNER"),
    ...(actorRole ? [membership(ACTOR_ID, actorRole)] : []),
    membership(TARGET_ID, "VIEWER"),
  ]);
  mockDocRepo.findById.mockResolvedValue({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    folderId: null,
    name: "Plan",
    createdById: OWNER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  } as any);

  const overrides: Record<string, DocRole> = { [OWNER_ID]: "VIEWER", [TARGET_ID]: "COMMENTER" };
  if (actorOverride) overrides[ACTOR_ID] = actorOverride;
  mockDocAccessRepo.findByDocumentAndUser.mockImplementation(async (_doc: string, userId: string) =>
    overrides[userId] ? override(userId, overrides[userId]!) : null,
  );
  mockDocAccessRepo.findByDocumentId.mockResolvedValue(
    Object.entries(overrides).map(([userId, role]) => override(userId, role)),
  );
  mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Engineering" } as any);
  mockNotifService.createNotification.mockResolvedValue(null as any);
}

let server: http.Server;
let baseUrl: string;

function request(method: "GET" | "PATCH" | "DELETE", suffix: string, body?: unknown) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access${suffix}`, {
    method,
    headers: {
      Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

const listAccess = () => request("GET", "");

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

function expectedRows(actorRole: "EDITOR" | "VIEWER" | "OWNER", actorOverride: DocRole | null) {
  const actorRow =
    actorRole === "OWNER"
      ? { workspaceRole: "OWNER", documentRole: null, effectiveAccess: "ADMINISTRATOR", accessSource: "WORKSPACE" }
      : actorOverride
        ? { workspaceRole: actorRole, documentRole: actorOverride, effectiveAccess: actorOverride, accessSource: "DOCUMENT" }
        : { workspaceRole: actorRole, documentRole: null, effectiveAccess: actorRole, accessSource: "WORKSPACE" };

  return [
    // OWNER: dormant VIEWER override hidden
    {
      userId: OWNER_ID,
      email: `${OWNER_ID}@example.com`,
      name: `Name ${OWNER_ID}`,
      workspaceRole: "OWNER",
      documentRole: null,
      effectiveAccess: "ADMINISTRATOR",
      accessSource: "WORKSPACE",
    },
    { userId: ACTOR_ID, email: `${ACTOR_ID}@example.com`, name: `Name ${ACTOR_ID}`, ...actorRow },
    {
      userId: TARGET_ID,
      email: `${TARGET_ID}@example.com`,
      name: `Name ${TARGET_ID}`,
      workspaceRole: "VIEWER",
      documentRole: "COMMENTER",
      effectiveAccess: "COMMENTER",
      accessSource: "DOCUMENT",
    },
  ];
}

describe("Document access list over HTTP (API-06)", () => {
  it("workspace EDITOR (inherited) receives 200 with the exact DTO array", async () => {
    arrange("EDITOR");

    const res = await listAccess();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: expectedRows("EDITOR", null) });
  });

  it("workspace VIEWER with a document EDITOR override receives 200 with the exact DTO array", async () => {
    arrange("VIEWER", "EDITOR");

    const res = await listAccess();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: expectedRows("VIEWER", "EDITOR") });
  });

  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR restricted to %s receives 403 with the exact body",
    async (restriction) => {
      arrange("EDITOR", restriction);

      const res = await listAccess();

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          message: "You do not have permission to view access for this document",
          statusCode: 403,
        },
      });
      expect(mockMemberRepo.findWorkspaceMembers).not.toHaveBeenCalled();
      expect(mockDocAccessRepo.findByDocumentId).not.toHaveBeenCalled();
    },
  );

  it("non-member receives 404", async () => {
    arrange(null);

    const res = await listAccess();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
  });

  it("OWNER receives 200 with the same rows (dormant OWNER override hidden)", async () => {
    arrange("OWNER", "VIEWER");

    const res = await listAccess();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: expectedRows("OWNER", null) });
  });

  it("an editor who can list access still gets 403 removing an override", async () => {
    arrange("EDITOR");

    const res = await request("DELETE", `/${TARGET_ID}`);

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      success: false,
      error: {
        message: "You do not have permission to manage document access in this workspace",
        statusCode: 403,
      },
    });
    expect(mockDocAccessRepo.deleteAccess).not.toHaveBeenCalled();
  });

  it("an editor who can list access still gets 403 updating an existing override", async () => {
    arrange("EDITOR");

    const res = await request("PATCH", `/${TARGET_ID}`, { role: "VIEWER" });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      success: false,
      error: {
        message: "Document editors cannot update existing document access permissions",
        statusCode: 403,
      },
    });
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });
});
