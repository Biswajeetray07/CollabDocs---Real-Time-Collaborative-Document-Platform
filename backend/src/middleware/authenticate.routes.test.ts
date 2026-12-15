import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { prisma } from "../lib/prisma.js";
import { signAccessToken } from "../lib/jwt.js";
import { errorHandler } from "./error.middleware.js";
import { workspaceInvitationRouter } from "../modules/workspace-invitations/workspace-invitation.routes.js";
import { workspaceChatService } from "../modules/workspace-chat/workspace-chat.service.js";
import { workspaceInvitationService } from "../modules/workspace-invitations/workspace-invitation.service.js";
import { documentVersionService } from "../modules/document-versions/document-version.service.js";
import { documentAccessService } from "../modules/document-access/document-access.service.js";
import { folderService } from "../modules/folders/folder.service.js";

// PERF-01 at the HTTP boundary: the real app and router mounts. Only the user lookup done by
// `authenticate` and the services behind the representative endpoints are mocked, so the
// number of prisma.user.findUnique calls is exactly the number of full authentication passes.
vi.mock("../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("../modules/workspace-chat/workspace-chat.service.js", () => {
  const service = { getMessages: vi.fn() };
  return { workspaceChatService: service, WorkspaceChatService: vi.fn(() => service) };
});

vi.mock("../modules/workspace-invitations/workspace-invitation.service.js", () => {
  const service = {
    listWorkspaceInvitations: vi.fn(),
    listReceivedInvitations: vi.fn(),
    createInvitation: vi.fn(),
    respondToInvitation: vi.fn(),
    cancelInvitation: vi.fn(),
  };
  return { workspaceInvitationService: service, WorkspaceInvitationService: vi.fn(() => service) };
});

vi.mock("../modules/document-versions/document-version.service.js", () => {
  const service = { listVersions: vi.fn() };
  return { documentVersionService: service, DocumentVersionService: vi.fn(() => service) };
});

vi.mock("../modules/document-access/document-access.service.js", () => {
  const service = { getDocumentAccess: vi.fn(), resolveDocumentAccess: vi.fn() };
  return { documentAccessService: service, DocumentAccessService: vi.fn(() => service) };
});

vi.mock("../modules/folders/folder.service.js", () => {
  const service = { listFolders: vi.fn() };
  return { folderService: service, FolderService: vi.fn(() => service) };
});

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;

const USER_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
const INVITATION_ID = "33333333-3333-4333-8333-333333333333";

let server: http.Server;
let baseUrl: string;
let token: string;

function call(method: string, path: string, authenticated: boolean, body?: unknown) {
  const headers: Record<string, string> = {};
  if (authenticated) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  token = signAccessToken({ userId: USER_ID, tv: 0 });
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
    name: "User",
    isEmailVerified: true,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    tokenVersion: 0,
  });
  vi.mocked(workspaceChatService.getMessages).mockResolvedValue({
    items: [],
    hasMore: false,
    nextCursor: null,
  } as any);
  vi.mocked(workspaceInvitationService.listWorkspaceInvitations).mockResolvedValue([] as any);
  vi.mocked(documentVersionService.listVersions).mockResolvedValue([] as any);
  vi.mocked(documentAccessService.getDocumentAccess).mockResolvedValue([] as any);
  vi.mocked(folderService.listFolders).mockResolvedValue([] as any);
});

describe("authenticate runs once per request (PERF-01)", () => {
  it.each([
    // [label, path, routers on the path that register router-level authenticate (before)]
    ["chat messages", `/api/workspaces/${WORKSPACE_ID}/chat/messages`, 6],
    ["workspace invitations", `/api/workspaces/${WORKSPACE_ID}/invitations`, 7],
    ["document versions", `/api/documents/${DOCUMENT_ID}/versions`, 2],
    ["document access", `/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access`, 5],
    ["folders", `/api/workspaces/${WORKSPACE_ID}/folders`, 3],
  ] as const)(
    "GET %s performs exactly one user lookup (previously %i passes)",
    async (_label, path, _previousPasses) => {
      const res = await call("GET", path, true);

      expect(res.status).toBe(200);
      expect(mockFindUser).toHaveBeenCalledTimes(1);
    },
  );
});

describe("protected endpoints stay protected (PERF-01)", () => {
  it.each([
    ["workspaces", "GET", "/api/workspaces"],
    ["memberships", "GET", `/api/workspaces/${WORKSPACE_ID}/members`],
    ["folders", "GET", `/api/workspaces/${WORKSPACE_ID}/folders`],
    ["documents", "GET", `/api/workspaces/${WORKSPACE_ID}/documents`],
    ["document access", "GET", `/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access`],
    ["chat", "GET", `/api/workspaces/${WORKSPACE_ID}/chat/messages`],
    ["document content", "GET", `/api/documents/${DOCUMENT_ID}/content`],
    ["document versions", "GET", `/api/documents/${DOCUMENT_ID}/versions`],
    ["shared with me", "GET", "/api/documents/shared-with-me"],
    ["comments", "GET", `/api/comments?targetType=DOCUMENT&targetId=${DOCUMENT_ID}`],
    ["notifications", "GET", "/api/notifications"],
    ["current user", "GET", "/api/users/me"],
    ["change password", "PATCH", "/api/auth/change-password"],
    ["received invitations", "GET", "/api/invitations/received"],
    ["respond to invitation", "PATCH", `/api/invitations/${INVITATION_ID}/respond`],
    ["cancel invitation", "PATCH", `/api/invitations/${INVITATION_ID}/cancel`],
    ["create invitation", "POST", `/api/workspaces/${WORKSPACE_ID}/invitations`],
    ["list workspace invitations", "GET", `/api/workspaces/${WORKSPACE_ID}/invitations`],
  ])("%s (%s %s) returns 401 without a token", async (_label, method, path) => {
    const res = await call(method, path, false, method === "GET" ? undefined : {});
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(body.error.statusCode).toBe(401);
    expect(mockFindUser).not.toHaveBeenCalled();
  });
});

describe("unknown /api paths reach the 404 handler (PERF-01)", () => {
  it.each(["/api/unknown", "/api/auth/typo"])(
    "GET %s without a token returns 404, not 401",
    async (path) => {
      const res = await call("GET", path, false);
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.error.message).toContain("Route not found");
    },
  );

  it("an unknown /api path with a valid token still returns 404, with no authentication pass", async () => {
    const res = await call("GET", "/api/undefined-endpoint", true);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error.message).toContain("Route not found");
    expect(mockFindUser).not.toHaveBeenCalled();
  });

  it("an unknown path under /api/workspaces with a valid token still returns 404", async () => {
    const res = await call("GET", `/api/workspaces/${WORKSPACE_ID}/chat/nonexistent-subroute`, true);

    expect(res.status).toBe(404);
    expect(mockFindUser).toHaveBeenCalledTimes(1);
  });
});

// In the full app, a token-less request to /api/workspaces/:id/invitations is already rejected
// by an earlier /api/workspaces router. Mounting the invitation router alone proves that each
// of its five routes enforces authentication itself, and that it has no router-level auth.
describe("the invitation router authenticates each route itself (PERF-01)", () => {
  let isolatedServer: http.Server;
  let isolatedUrl: string;

  beforeAll(async () => {
    const isolated = express();
    isolated.use(express.json());
    isolated.use("/api", workspaceInvitationRouter);
    isolated.use((_req, res) => {
      res.status(404).json({ fellThrough: true });
    });
    isolated.use(errorHandler);
    await new Promise<void>((resolve) => {
      isolatedServer = isolated.listen(0, () => resolve());
    });
    isolatedUrl = `http://127.0.0.1:${(isolatedServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      isolatedServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it.each([
    ["GET", "/api/invitations/received"],
    ["PATCH", `/api/invitations/${INVITATION_ID}/respond`],
    ["PATCH", `/api/invitations/${INVITATION_ID}/cancel`],
    ["POST", `/api/workspaces/${WORKSPACE_ID}/invitations`],
    ["GET", `/api/workspaces/${WORKSPACE_ID}/invitations`],
  ])("%s %s returns 401 without a token", async (method, path) => {
    const res = await fetch(`${isolatedUrl}${path}`, {
      method,
      headers: method === "GET" ? {} : { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify({}),
    });

    expect(res.status).toBe(401);
    expect(vi.mocked(workspaceInvitationService.listWorkspaceInvitations)).not.toHaveBeenCalled();
    expect(vi.mocked(workspaceInvitationService.listReceivedInvitations)).not.toHaveBeenCalled();
    expect(vi.mocked(workspaceInvitationService.createInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(workspaceInvitationService.respondToInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(workspaceInvitationService.cancelInvitation)).not.toHaveBeenCalled();
  });

  it("an unmatched path passes through the router without authentication", async () => {
    const res = await fetch(`${isolatedUrl}/api/something-else`);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ fellThrough: true });
    expect(mockFindUser).not.toHaveBeenCalled();
  });
});
