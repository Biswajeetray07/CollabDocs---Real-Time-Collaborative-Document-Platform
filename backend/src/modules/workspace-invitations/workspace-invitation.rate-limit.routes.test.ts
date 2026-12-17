import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { workspaceInvitationService } from "./workspace-invitation.service.js";
import {
  CREATE_INVITATION_HOURLY_LIMIT,
  resetInvitationRateLimits,
} from "./workspace-invitation.rate-limits.js";

// The per-user limit on POST /api/workspaces/:workspaceId/invitations over HTTP: real app,
// routes, authenticate and rate-limit middleware. Rate limiting is switched on for this file
// (the test setup turns it off everywhere else); the service and database client are mocked.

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

vi.mock("./workspace-invitation.service.js", () => ({
  workspaceInvitationService: { createInvitation: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(workspaceInvitationService);

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";

let server: http.Server;
let baseUrl: string;

function invite(userId: string | null, index = 0) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
    },
    body: JSON.stringify({ email: `person${index}@example.com`, role: "VIEWER" }),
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
  resetInvitationRateLimits();
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Inviter",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  mockService.createInvitation.mockResolvedValue({ id: "inv" } as never);
});

describe("POST /api/workspaces/:workspaceId/invitations rate limit", () => {
  it(`allows ${CREATE_INVITATION_HOURLY_LIMIT} invitations per user per hour, then answers 429`, async () => {
    expect(CREATE_INVITATION_HOURLY_LIMIT).toBe(20);

    for (let i = 0; i < CREATE_INVITATION_HOURLY_LIMIT; i += 1) {
      const res = await invite(USER_A, i);
      expect(res.status, `request ${i + 1}`).toBe(201);
    }

    const blocked = await invite(USER_A, 99);

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockService.createInvitation).toHaveBeenCalledTimes(CREATE_INVITATION_HOURLY_LIMIT);
  }, 30_000);

  it("counts each user separately", async () => {
    for (let i = 0; i < CREATE_INVITATION_HOURLY_LIMIT; i += 1) {
      await invite(USER_A, i);
    }

    const otherUser = await invite(USER_B);

    expect(otherUser.status).toBe(201);
  }, 30_000);

  it("rejects a request without a token with 401 before counting it", async () => {
    const res = await invite(null);

    expect(res.status).toBe(401);
    expect(mockService.createInvitation).not.toHaveBeenCalled();
  });
});
