import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { documentVersionService } from "./document-version.service.js";
import {
  RESTORE_VERSION_MINUTE_LIMIT,
  SAVE_VERSION_MINUTE_LIMIT,
  resetVersionRateLimits,
} from "./document-version.rate-limits.js";

// The per-user limits on saving and restoring versions over HTTP: real app, routes, authenticate
// and rate-limit middleware. Rate limiting is switched on for this file (the test setup turns it
// off everywhere else); the service and database client are mocked.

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

vi.mock("./document-version.service.js", () => ({
  documentVersionService: {
    createVersion: vi.fn(),
    listVersions: vi.fn(),
    getVersionByNumber: vi.fn(),
    restoreVersion: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(documentVersionService);

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000040";

let server: http.Server;
let baseUrl: string;

function post(path: string, userId: string | null) {
  return fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
    },
    body: JSON.stringify({}),
  });
}

const save = (userId: string | null) => post("/versions", userId);
const restore = (userId: string | null) => post("/versions/1/restore", userId);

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
  resetVersionRateLimits();
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Editor",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  mockService.createVersion.mockResolvedValue({ version: { id: "v" }, isDuplicate: false } as never);
  mockService.restoreVersion.mockResolvedValue({ version: { id: "v" }, content: {} } as never);
});

describe("POST /api/documents/:documentId/versions rate limit", () => {
  it(`allows ${SAVE_VERSION_MINUTE_LIMIT} saves per user per minute, then answers 429`, async () => {
    expect(SAVE_VERSION_MINUTE_LIMIT).toBe(10);

    for (let i = 0; i < SAVE_VERSION_MINUTE_LIMIT; i += 1) {
      const res = await save(USER_A);
      expect(res.status, `request ${i + 1}`).toBe(201);
    }

    const blocked = await save(USER_A);

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockService.createVersion).toHaveBeenCalledTimes(SAVE_VERSION_MINUTE_LIMIT);
  }, 30_000);

  it("counts each user separately", async () => {
    for (let i = 0; i < SAVE_VERSION_MINUTE_LIMIT; i += 1) {
      await save(USER_A);
    }

    const otherUser = await save(USER_B);

    expect(otherUser.status).toBe(201);
  }, 30_000);

  it("rejects a request without a token with 401 before counting it", async () => {
    const res = await save(null);

    expect(res.status).toBe(401);
    expect(mockService.createVersion).not.toHaveBeenCalled();
  });
});

describe("POST /api/documents/:documentId/versions/:versionNumber/restore rate limit", () => {
  it(`allows ${RESTORE_VERSION_MINUTE_LIMIT} restores per user per minute, then answers 429`, async () => {
    expect(RESTORE_VERSION_MINUTE_LIMIT).toBe(5);

    for (let i = 0; i < RESTORE_VERSION_MINUTE_LIMIT; i += 1) {
      const res = await restore(USER_A);
      expect(res.status, `request ${i + 1}`).toBe(200);
    }

    const blocked = await restore(USER_A);

    expect(blocked.status).toBe(429);
    expect(mockService.restoreVersion).toHaveBeenCalledTimes(RESTORE_VERSION_MINUTE_LIMIT);
  }, 30_000);

  it("is a separate window from saving", async () => {
    for (let i = 0; i < RESTORE_VERSION_MINUTE_LIMIT; i += 1) {
      await restore(USER_A);
    }

    const res = await save(USER_A);

    expect(res.status).toBe(201);
  }, 30_000);
});
