import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { workspaceChatService } from "./workspace-chat.service.js";
import {
  SEND_MESSAGE_MINUTE_LIMIT,
  resetChatRateLimits,
} from "./workspace-chat.rate-limits.js";

// The per-user limit on sending chat messages over HTTP: real app, routes, authenticate and
// rate-limit middleware. Rate limiting is switched on for this file (the test setup turns it off
// everywhere else); the service and database client are mocked.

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

vi.mock("./workspace-chat.service.js", () => ({
  workspaceChatService: {
    getChat: vi.fn(),
    getMessages: vi.fn(),
    sendMessage: vi.fn(),
    deleteMessage: vi.fn(),
    advanceReadCursor: vi.fn(),
    getUnreadCount: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockService = vi.mocked(workspaceChatService);

const USER_A = "00000000-0000-4000-8000-00000000000a";
const USER_B = "00000000-0000-4000-8000-00000000000b";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
const OTHER_WORKSPACE_ID = "00000000-0000-4000-8000-000000000011";

let server: http.Server;
let baseUrl: string;

function send(userId: string | null, workspaceId = WORKSPACE_ID) {
  return fetch(`${baseUrl}/api/workspaces/${workspaceId}/chat/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
    },
    body: JSON.stringify({ content: "Hello" }),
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
  resetChatRateLimits();
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Member",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  mockService.sendMessage.mockResolvedValue({ id: "m" } as never);
});

describe("POST /api/workspaces/:workspaceId/chat/messages rate limit", () => {
  it(`allows ${SEND_MESSAGE_MINUTE_LIMIT} messages per user per minute, then answers 429`, async () => {
    expect(SEND_MESSAGE_MINUTE_LIMIT).toBe(30);

    for (let i = 0; i < SEND_MESSAGE_MINUTE_LIMIT; i += 1) {
      const res = await send(USER_A);
      expect(res.status, `request ${i + 1}`).toBe(201);
    }

    const blocked = await send(USER_A);

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(mockService.sendMessage).toHaveBeenCalledTimes(SEND_MESSAGE_MINUTE_LIMIT);
  }, 30_000);

  it("counts each user separately", async () => {
    for (let i = 0; i < SEND_MESSAGE_MINUTE_LIMIT; i += 1) {
      await send(USER_A);
    }

    const otherUser = await send(USER_B);

    expect(otherUser.status).toBe(201);
  }, 30_000);

  it("counts a user's messages across workspaces together", async () => {
    for (let i = 0; i < SEND_MESSAGE_MINUTE_LIMIT; i += 1) {
      await send(USER_A);
    }

    const elsewhere = await send(USER_A, OTHER_WORKSPACE_ID);

    expect(elsewhere.status).toBe(429);
  }, 30_000);

  it("rejects a request without a token with 401 before counting it", async () => {
    const res = await send(null);

    expect(res.status).toBe(401);
    expect(mockService.sendMessage).not.toHaveBeenCalled();
  });
});
