import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { workspaceRepository } from "./workspace.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import type { Workspace, WorkspaceMembership } from "../../generated/prisma/client.js";

// Real routes, validators, authenticate, controller, service and error handler.
// Mocked: the Prisma user lookup (for authenticate), the transaction runner used by
// workspace deletion, and the workspace and comment repositories.
const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("../comments/comment.repository.js", () => ({
  CommentRepository: vi.fn(),
  commentRepository: { deleteByWorkspaceDocuments: vi.fn() },
}));

vi.mock("./workspace.repository.js", () => ({
  WorkspaceRepository: vi.fn(),
  workspaceRepository: {
    createWorkspaceWithOwner: vi.fn(),
    findWorkspacesByUserId: vi.fn(),
    findByIdWithUserMembership: vi.fn(),
    findMembership: vi.fn(),
    findById: vi.fn(),
    updateWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
    lockWorkspaceForNoKeyUpdate: vi.fn(),
    lockMembershipsForUpdate: vi.fn(),
    lockDocumentsForUpdate: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockRepo = vi.mocked(workspaceRepository);
const mockCommentRepo = vi.mocked(commentRepository);

// ─── Fixtures ────────────────────────────────────────────────────────────────

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = new Date("2026-10-01T09:00:00.000Z");
const UPDATED_AT = new Date("2026-10-02T09:00:00.000Z");

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return { id: WORKSPACE_ID, name: "Engineering", createdAt: CREATED_AT, updatedAt: UPDATED_AT, ...overrides };
}

function makeMembership(role: WorkspaceRole, overrides: Partial<WorkspaceMembership> = {}): WorkspaceMembership {
  return {
    id: `mem-${role}`,
    workspaceId: WORKSPACE_ID,
    userId: ACTOR_ID,
    role,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

/** WorkspaceDTO as serialized over HTTP (dates become ISO strings). */
function dtoJson(workspace: Workspace, role: WorkspaceRole) {
  return {
    id: workspace.id,
    name: workspace.name,
    role,
    createdAt: workspace.createdAt.toISOString(),
    updatedAt: workspace.updatedAt.toISOString(),
  };
}

// ─── HTTP helpers ────────────────────────────────────────────────────────────

let server: http.Server;
let baseUrl: string;

function call(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { body?: unknown; auth?: boolean } = {},
) {
  const headers: Record<string, string> = {};
  if (options.auth !== false) {
    headers.Authorization = `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}`;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${baseUrl}/api/workspaces${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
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
  vi.resetAllMocks();
  // authenticate: the token's user exists, with the version the token carries (SEC-04)
  mockFindUser.mockResolvedValue({
    id: ACTOR_ID,
    email: "actor@example.com",
    name: "Actor",
    isEmailVerified: true,
    createdAt: CREATED_AT,
    tokenVersion: 0,
  });
});

const INVALID_NAMES: Array<[string, unknown]> = [
  ["empty", { name: "" }],
  ["whitespace-only", { name: "     " }],
  ["longer than 100 characters", { name: "x".repeat(101) }],
  ["missing", {}],
  ["non-string", { name: 12345 }],
];

function expectValidationError(body: any) {
  expect(body).toMatchObject({
    success: false,
    error: { message: "Validation failed", statusCode: 400 },
  });
  expect(body.error.details.map((d: { field: string }) => d.field)).toContain("name");
}

// ─── Authentication ──────────────────────────────────────────────────────────

describe("Workspace routes — authentication", () => {
  it.each([
    ["POST", ""],
    ["GET", ""],
    ["GET", `/${WORKSPACE_ID}`],
    ["PATCH", `/${WORKSPACE_ID}`],
    ["DELETE", `/${WORKSPACE_ID}`],
  ] as const)("%s /api/workspaces%s without a token returns 401", async (method, path) => {
    const res = await call(method, path, {
      auth: false,
      body: method === "POST" || method === "PATCH" ? { name: "Team" } : undefined,
    });
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body).toEqual({
      success: false,
      error: { message: "Authorization header is missing", statusCode: 401 },
    });
    expect(mockFindUser).not.toHaveBeenCalled();
    for (const fn of Object.values(mockRepo)) expect(fn).not.toHaveBeenCalled();
  });
});

// ─── POST /api/workspaces ────────────────────────────────────────────────────

describe("POST /api/workspaces", () => {
  it("creates a workspace and returns 201 with the DTO and OWNER role", async () => {
    const workspace = makeWorkspace({ name: "New Team" });
    mockRepo.createWorkspaceWithOwner.mockResolvedValue({
      workspace,
      membership: makeMembership(WorkspaceRole.OWNER),
    });

    const res = await call("POST", "", { body: { name: "New Team" } });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body).toEqual({ success: true, data: dtoJson(workspace, WorkspaceRole.OWNER) });
    expect(mockRepo.createWorkspaceWithOwner).toHaveBeenCalledWith({ name: "New Team", userId: ACTOR_ID });
  });

  it("accepts a 100-character name and trims surrounding whitespace", async () => {
    const name = "n".repeat(100);
    mockRepo.createWorkspaceWithOwner.mockResolvedValue({
      workspace: makeWorkspace({ name }),
      membership: makeMembership(WorkspaceRole.OWNER),
    });

    const res = await call("POST", "", { body: { name: `  ${name}  ` } });

    expect(res.status).toBe(201);
    expect(mockRepo.createWorkspaceWithOwner).toHaveBeenCalledWith({ name, userId: ACTOR_ID });
  });

  it("ignores unknown body properties (stripped by the schema); the creator is still OWNER", async () => {
    mockRepo.createWorkspaceWithOwner.mockResolvedValue({
      workspace: makeWorkspace({ name: "Team" }),
      membership: makeMembership(WorkspaceRole.OWNER),
    });

    const res = await call("POST", "", {
      body: { name: "Team", role: "VIEWER", userId: "someone-else", id: OTHER_WORKSPACE_ID },
    });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.data.role).toBe(WorkspaceRole.OWNER);
    expect(mockRepo.createWorkspaceWithOwner).toHaveBeenCalledWith({ name: "Team", userId: ACTOR_ID });
  });

  it.each(INVALID_NAMES)("rejects a %s name with 400 and creates nothing", async (_label, payload) => {
    const res = await call("POST", "", { body: payload });

    expect(res.status).toBe(400);
    expectValidationError(await res.json());
    expect(mockRepo.createWorkspaceWithOwner).not.toHaveBeenCalled();
  });
});

// ─── GET /api/workspaces ─────────────────────────────────────────────────────

describe("GET /api/workspaces", () => {
  it("returns the caller's workspaces, each with the caller's membership role", async () => {
    const engineering = makeWorkspace();
    const design = makeWorkspace({ id: OTHER_WORKSPACE_ID, name: "Design" });
    mockRepo.findWorkspacesByUserId.mockResolvedValue([
      { ...makeMembership(WorkspaceRole.ADMIN), workspace: engineering },
      { ...makeMembership(WorkspaceRole.VIEWER, { workspaceId: OTHER_WORKSPACE_ID }), workspace: design },
    ]);

    const res = await call("GET", "");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: [dtoJson(engineering, WorkspaceRole.ADMIN), dtoJson(design, WorkspaceRole.VIEWER)],
    });
    expect(mockRepo.findWorkspacesByUserId).toHaveBeenCalledWith(ACTOR_ID);
  });

  it("returns an empty array when the caller has no memberships", async () => {
    mockRepo.findWorkspacesByUserId.mockResolvedValue([]);

    const res = await call("GET", "");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: [] });
  });
});

// ─── GET /api/workspaces/:id ─────────────────────────────────────────────────

describe("GET /api/workspaces/:id", () => {
  it("returns the workspace detail for a member", async () => {
    const workspace = makeWorkspace();
    mockRepo.findByIdWithUserMembership.mockResolvedValue({
      ...workspace,
      memberships: [makeMembership(WorkspaceRole.EDITOR)],
      _count: { memberships: 3 },
    });

    const res = await call("GET", `/${WORKSPACE_ID}`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: { ...dtoJson(workspace, WorkspaceRole.EDITOR), membersCount: 3 },
    });
    expect(mockRepo.findByIdWithUserMembership).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_ID);
  });

  it("returns an identical 404 for a nonexistent workspace and one the caller is not a member of", async () => {
    mockRepo.findByIdWithUserMembership.mockResolvedValueOnce(null);
    const missing = await call("GET", `/${WORKSPACE_ID}`);

    mockRepo.findByIdWithUserMembership.mockResolvedValueOnce({
      ...makeWorkspace({ id: OTHER_WORKSPACE_ID }),
      memberships: [],
      _count: { memberships: 5 },
    });
    const foreign = await call("GET", `/${OTHER_WORKSPACE_ID}`);

    expect(missing.status).toBe(404);
    expect(foreign.status).toBe(404);
    const missingBody = await missing.text();
    expect(await foreign.text()).toBe(missingBody);
    expect(JSON.parse(missingBody)).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
  });
});

// ─── PATCH /api/workspaces/:id ───────────────────────────────────────────────

describe("PATCH /api/workspaces/:id", () => {
  it.each([WorkspaceRole.OWNER, WorkspaceRole.ADMIN])(
    "%s can rename and receives the DTO with their own role",
    async (role) => {
      const renamed = makeWorkspace({ name: "Renamed" });
      mockRepo.findMembership.mockResolvedValue(makeMembership(role));
      mockRepo.updateWorkspace.mockResolvedValue(renamed);

      const res = await call("PATCH", `/${WORKSPACE_ID}`, { body: { name: "Renamed" } });
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body).toEqual({ success: true, data: dtoJson(renamed, role) });
      expect(mockRepo.updateWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, { name: "Renamed" });
    },
  );

  it.each([WorkspaceRole.EDITOR, WorkspaceRole.VIEWER])("%s receives 403 and nothing is updated", async (role) => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(role));

    const res = await call("PATCH", `/${WORKSPACE_ID}`, { body: { name: "Renamed" } });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "You do not have permission to update this workspace", statusCode: 403 },
    });
    expect(mockRepo.updateWorkspace).not.toHaveBeenCalled();
  });

  it("a non-member receives 404 and nothing is updated", async () => {
    mockRepo.findMembership.mockResolvedValue(null);

    const res = await call("PATCH", `/${WORKSPACE_ID}`, { body: { name: "Renamed" } });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
    expect(mockRepo.updateWorkspace).not.toHaveBeenCalled();
  });

  it.each(INVALID_NAMES)("rejects a %s name with 400 before any authorization lookup", async (_label, payload) => {
    const res = await call("PATCH", `/${WORKSPACE_ID}`, { body: payload });

    expect(res.status).toBe(400);
    expectValidationError(await res.json());
    expect(mockRepo.findMembership).not.toHaveBeenCalled();
    expect(mockRepo.updateWorkspace).not.toHaveBeenCalled();
  });
});

// ─── DELETE /api/workspaces/:id ──────────────────────────────────────────────

describe("DELETE /api/workspaces/:id", () => {
  it("OWNER deletes the workspace and receives the success response", async () => {
    mockRepo.findMembership.mockResolvedValue(makeMembership(WorkspaceRole.OWNER));
    mockRepo.deleteWorkspace.mockResolvedValue(makeWorkspace());
    mockCommentRepo.deleteByWorkspaceDocuments.mockResolvedValue(0);
    // DATA-08 deletion locks
    mockRepo.lockWorkspaceForNoKeyUpdate.mockResolvedValue(true);
    // RT-02: the membership lock returns the locked { id, userId } rows
    mockRepo.lockMembershipsForUpdate.mockResolvedValue([{ id: "mem-OWNER", userId: ACTOR_ID }]);
    mockRepo.lockDocumentsForUpdate.mockResolvedValue(0);

    const res = await call("DELETE", `/${WORKSPACE_ID}`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      data: { message: "Workspace deleted successfully" },
    });
    expect(mockRepo.lockWorkspaceForNoKeyUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.lockMembershipsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.lockDocumentsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockCommentRepo.deleteByWorkspaceDocuments).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
    expect(mockRepo.deleteWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, fakeTx);
  });

  it.each([WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.VIEWER])(
    "%s receives 403 and nothing is deleted",
    async (role) => {
      mockRepo.findMembership.mockResolvedValue(makeMembership(role));

      const res = await call("DELETE", `/${WORKSPACE_ID}`);

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: { message: "Only the workspace owner can delete this workspace", statusCode: 403 },
      });
      expect(mockCommentRepo.deleteByWorkspaceDocuments).not.toHaveBeenCalled();
      expect(mockRepo.deleteWorkspace).not.toHaveBeenCalled();
    },
  );

  it("a non-member receives 404 and nothing is deleted", async () => {
    mockRepo.findMembership.mockResolvedValue(null);

    const res = await call("DELETE", `/${WORKSPACE_ID}`);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
    expect(mockCommentRepo.deleteByWorkspaceDocuments).not.toHaveBeenCalled();
    expect(mockRepo.deleteWorkspace).not.toHaveBeenCalled();
  });
});
