import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { activityService } from "./activity.service.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { encodeTimestampIdCursor } from "../../lib/pagination-cursor.js";
import { NotFoundError } from "../../errors/app.error.js";

// Real routes, authenticate middleware, query validation and controller. The service is mocked
// (its own tests cover membership and paging); the database client is mocked so authenticate
// can load the user.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./activity.service.js", () => ({
  activityService: { listActivity: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(activityService);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";
const EMPTY_PAGE = { items: [], nextCursor: null, hasMore: false };
const VALID_CURSOR = encodeTimestampIdCursor({
  createdAt: new Date("2026-12-17T09:00:00.000Z"),
  id: "00000000-0000-4000-8000-000000000099",
});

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
  mockService.listActivity.mockResolvedValue(EMPTY_PAGE);
});

describe("GET /api/workspaces/:workspaceId/activity", () => {
  it("returns the feed page for the workspace in the URL with default limit 20", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/activity`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({ success: true, data: EMPTY_PAGE });
    expect(mockService.listActivity).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID, { limit: 20 });
  });

  it("passes limit and cursor through", async () => {
    const res = await get(
      `/api/workspaces/${WORKSPACE_ID}/activity?limit=5&cursor=${encodeURIComponent(VALID_CURSOR)}`,
      authHeader(),
    );

    expect(res.status).toBe(200);
    expect(mockService.listActivity).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID, {
      limit: 5,
      cursor: VALID_CURSOR,
    });
  });

  it("returns the service's 404 for a non-member", async () => {
    mockService.listActivity.mockRejectedValue(new NotFoundError("Workspace not found"));

    const res = await get(`/api/workspaces/${WORKSPACE_ID}/activity`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
  });

  it("rejects a limit above 50 with 400 without calling the service", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/activity?limit=51`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(mockService.listActivity).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed cursor", "?cursor=not-a-cursor!"],
    ["a repeated cursor", `?cursor=${VALID_CURSOR}&cursor=${VALID_CURSOR}`],
  ])("rejects %s with 400 Invalid pagination cursor", async (_label, query) => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/activity${query}`, authHeader());

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Invalid pagination cursor", statusCode: 400 },
    });
    expect(mockService.listActivity).not.toHaveBeenCalled();
  });

  it("rejects a request without an access token with 401", async () => {
    const res = await get(`/api/workspaces/${WORKSPACE_ID}/activity`);

    expect(res.status).toBe(401);
    expect(mockService.listActivity).not.toHaveBeenCalled();
  });
});
