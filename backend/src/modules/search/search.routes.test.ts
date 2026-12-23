import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { searchService } from "./search.service.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { NotFoundError } from "../../errors/app.error.js";

// Real routes, authenticate middleware, query validation and controller. The service is mocked
// (its own tests cover scoping); the database client is mocked so authenticate can load the user.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./search.service.js", () => ({
  searchService: { searchAll: vi.fn(), searchWorkspace: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(searchService);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";
const EMPTY_RESULT = { query: "plan", documents: [], folders: [] };

let server: http.Server;
let baseUrl: string;

function get(path: string, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, { headers });
}

function authHeader() {
  return { Authorization: `Bearer ${signAccessToken({ userId: USER_ID, tv: 0 })}` };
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
    id: USER_ID,
    email: "member@example.com",
    name: "Member",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  });
  mockService.searchAll.mockResolvedValue(EMPTY_RESULT);
  mockService.searchWorkspace.mockResolvedValue(EMPTY_RESULT);
});

describe("GET /api/search", () => {
  it("searches all workspaces with the validated query", async () => {
    const res = await get("/api/search?q=%20plan%20&limit=5", authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ success: true, data: EMPTY_RESULT });
    expect(mockService.searchAll).toHaveBeenCalledWith(USER_ID, { q: "plan", limit: 5, in: "all" });
  });

  it("passes in=name through", async () => {
    const res = await get("/api/search?q=plan&in=name", authHeader());

    expect(res.status).toBe(200);
    expect(mockService.searchAll).toHaveBeenCalledWith(USER_ID, { q: "plan", limit: 20, in: "name" });
  });

  it.each([
    ["a missing query", ""],
    ["a one-character query", "?q=a"],
    ["a limit above 50", "?q=plan&limit=51"],
    ["an unknown in value", "?q=plan&in=content"],
  ])("rejects %s with 400 without searching", async (_label, query) => {
    const res = await get(`/api/search${query}`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(mockService.searchAll).not.toHaveBeenCalled();
  });

  it("rejects a request without an access token with 401", async () => {
    const res = await get("/api/search?q=plan");

    expect(res.status).toBe(401);
    expect(mockService.searchAll).not.toHaveBeenCalled();
  });
});

describe("GET /api/workspaces/:workspaceId/search", () => {
  it("searches the workspace in the URL", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/search?q=plan`, authHeader());

    expect(res.status).toBe(200);
    expect(mockService.searchWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID, {
      q: "plan",
      limit: 20,
      in: "all",
    });
    expect(mockService.searchAll).not.toHaveBeenCalled();
  });

  it("returns the service's 404 for a non-member", async () => {
    mockService.searchWorkspace.mockRejectedValue(new NotFoundError("Workspace not found"));

    const res = await get(`/api/workspaces/${WORKSPACE_ID}/search?q=plan`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
  });

  it("rejects an invalid query with 400 without searching", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/search?q=a`, authHeader());

    expect(res.status).toBe(400);
    expect(mockService.searchWorkspace).not.toHaveBeenCalled();
  });

  it("rejects a request without an access token with 401", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/search?q=plan`);

    expect(res.status).toBe(401);
    expect(mockService.searchWorkspace).not.toHaveBeenCalled();
  });
});
