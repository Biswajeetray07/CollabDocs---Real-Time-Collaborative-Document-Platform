import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { searchService } from "./search.service.js";
import { SEARCH_MINUTE_LIMIT, resetSearchRateLimits } from "./search.rate-limits.js";

// The per-user search limit over HTTP: real app, routes, authenticate and rate-limit middleware.
// Rate limiting is switched on for this file (the test setup turns it off everywhere else); the
// service and database client are mocked.

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    ...actual,
    env: { ...actual.env, RATE_LIMIT_ENABLED: true, TRUST_PROXY: undefined },
  };
});

vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./search.service.js", () => ({
  searchService: {
    searchAll: vi.fn(),
    searchWorkspace: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(searchService);

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";

const EMPTY_RESULT = { query: "plan", documents: [], folders: [] };

let server: http.Server;
let baseUrl: string;

function searchAll(userId: string | null) {
  return fetch(`${baseUrl}/api/search?q=plan`, {
    headers: userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {},
  });
}

function searchWorkspace(userId: string) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/search?q=plan`, {
    headers: { Authorization: `Bearer ${signAccessToken({ userId })}` },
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
  vi.clearAllMocks();
  resetSearchRateLimits();
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Member",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  mockService.searchAll.mockResolvedValue(EMPTY_RESULT as never);
  mockService.searchWorkspace.mockResolvedValue(EMPTY_RESULT as never);
});

describe("search rate limit", () => {
  it(`allows ${SEARCH_MINUTE_LIMIT} searches per user per minute, then answers 429`, async () => {
    expect(SEARCH_MINUTE_LIMIT).toBe(60);

    for (let i = 0; i < SEARCH_MINUTE_LIMIT; i += 1) {
      const res = await searchAll(USER_A);
      expect(res.status, `request ${i + 1}`).toBe(200);
    }

    const blocked = await searchAll(USER_A);

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockService.searchAll).toHaveBeenCalledTimes(SEARCH_MINUTE_LIMIT);
  }, 30_000);

  it("counts workspace and global searches together", async () => {
    for (let i = 0; i < SEARCH_MINUTE_LIMIT; i += 1) {
      await searchAll(USER_A);
    }

    const inWorkspace = await searchWorkspace(USER_A);

    expect(inWorkspace.status).toBe(429);
    expect(mockService.searchWorkspace).not.toHaveBeenCalled();
  }, 30_000);

  it("counts each user separately", async () => {
    for (let i = 0; i < SEARCH_MINUTE_LIMIT; i += 1) {
      await searchWorkspace(USER_A);
    }

    const otherUser = await searchWorkspace(USER_B);

    expect(otherUser.status).toBe(200);
  }, 30_000);

  it("rejects a request without a token with 401 before counting it", async () => {
    const res = await searchAll(null);

    expect(res.status).toBe(401);
    expect(mockService.searchAll).not.toHaveBeenCalled();
  });
});
