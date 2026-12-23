import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { ASSISTANT_MINUTE_LIMIT, resetAssistantRateLimits } from "./assistant.rate-limits.js";

// The assistant gateway over HTTP: real app, authenticate, rate limits and validation, with a
// fake AI service on a random port standing in for ai-service/. Rate limiting is switched on for
// this file; the database client and the membership lookup are mocked.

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

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;

const USER_ID = "00000000-0000-4000-8000-00000000000a";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
const SERVICE_TOKEN = "s".repeat(32);
const STREAM = 'event: text\ndata: {"text": "Hi"}\n\nevent: done\ndata: {}\n\n';

const BODY = {
  card: "summarise",
  model: "qwen",
  messages: [{ role: "user", content: "Summarise this document" }],
  document: {
    id: "00000000-0000-4000-8000-000000000020",
    title: "Q3 plan",
    text: "We launch in May.",
    canEdit: true,
    blocks: [0],
    post: { summary: "What is new", tags: ["Launch"] },
    paper: { format: "APA", sources: ["he2016deep: Deep residual learning"] },
  },
};

// The fake AI service: records what it received and answers with `reply`.
let reply: { status: number; body: string } = { status: 200, body: STREAM };
let received: { headers: http.IncomingHttpHeaders; body: unknown } | null = null;

let appServer: http.Server;
let aiServer: http.Server;
let baseUrl: string;

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? `http://127.0.0.1:${address.port}` : "");
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

function ask(body: unknown = BODY, userId: string | null = USER_ID) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/assistant/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  aiServer = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8"); // keeps a letter whole when its bytes arrive in two chunks
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      received = { headers: req.headers, body: JSON.parse(raw) };
      res.writeHead(reply.status, { "Content-Type": "text/event-stream" });
      res.end(reply.body);
    });
  });
  env.AI_SERVICE_URL = await listen(aiServer);
  env.AI_SERVICE_TOKEN = SERVICE_TOKEN;

  appServer = http.createServer(app);
  baseUrl = await listen(appServer);
});

afterAll(async () => {
  await close(appServer);
  await close(aiServer);
});

beforeEach(() => {
  vi.restoreAllMocks();
  resetAssistantRateLimits();
  reply = { status: 200, body: STREAM };
  received = null;
  env.AI_SERVICE_TOKEN = SERVICE_TOKEN;
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Member",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  vi.spyOn(membershipRepository, "findMembership").mockResolvedValue({ role: "EDITOR" } as never);
});

describe("POST /api/workspaces/:workspaceId/assistant/chat", () => {
  it("streams the AI service's events back to the browser", async () => {
    const res = await ask();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(await res.text()).toBe(STREAM);
  });

  it("forwards the request with the workspace id and the internal token", async () => {
    await (await ask()).text();

    expect(received?.headers["x-internal-token"]).toBe(SERVICE_TOKEN);
    expect(received?.body).toEqual({ workspaceId: WORKSPACE_ID, ...BODY });
  });

  it("forwards the user's own login, so the agent's lookups act as that user", async () => {
    const token = signAccessToken({ userId: USER_ID });
    const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/assistant/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(BODY),
    });
    await res.text();

    expect(received?.headers["x-user-token"]).toBe(token);
  });

  it("rejects a request without a login with 401", async () => {
    const res = await ask(BODY, null);

    expect(res.status).toBe(401);
    expect(received).toBeNull();
  });

  it("answers 404 to someone who is not a member of the workspace", async () => {
    vi.spyOn(membershipRepository, "findMembership").mockResolvedValue(null);

    const res = await ask();

    expect(res.status).toBe(404);
    expect(received).toBeNull();
  });

  it("rejects a malformed request with 400 before calling the AI service", async () => {
    const tooMany = Array.from({ length: 21 }, () => ({ role: "user", content: "hi" }));

    for (const body of [
      { ...BODY, messages: [] },
      { ...BODY, messages: tooMany },
      { ...BODY, model: "gpt-9" },
      { ...BODY, extra: 1 },
    ]) {
      expect((await ask(body)).status).toBe(400);
    }
    expect(received).toBeNull();
  });

  it("accepts the longest allowed document in a script that takes 3 bytes per letter", async () => {
    const text = "क".repeat(300_000); // about 900 KB, above the 500 KB limit of the other routes

    const res = await ask({ ...BODY, document: { ...BODY.document, text } });
    await res.text();

    expect(res.status).toBe(200);
    expect((received?.body as typeof BODY).document.text).toBe(text);
  });

  it("answers 413 above the assistant's own limit", async () => {
    const res = await ask({ ...BODY, document: { ...BODY.document, text: "x".repeat(2_200_000) } });

    expect(res.status).toBe(413);
    expect(received).toBeNull();
  });

  it("answers 400 when the AI service cannot do the card (422)", async () => {
    reply = { status: 422, body: "{}" };

    expect((await ask()).status).toBe(400);
  });

  it("answers 503 when the AI service fails or is not set up", async () => {
    reply = { status: 500, body: "boom" };
    expect((await ask()).status).toBe(503);

    env.AI_SERVICE_TOKEN = undefined;
    const notSetUp = await ask();
    expect(notSetUp.status).toBe(503);
    expect((await notSetUp.json()).error.message).toBe("The assistant is not set up on this server.");
  });

  it(`allows ${ASSISTANT_MINUTE_LIMIT} requests per user per minute, then answers 429`, async () => {
    for (let i = 0; i < ASSISTANT_MINUTE_LIMIT; i += 1) {
      const res = await ask();
      expect(res.status, `request ${i + 1}`).toBe(200);
      await res.text();
    }

    const blocked = await ask();

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  }, 30_000);
});

describe("POST /api/workspaces/:workspaceId/assistant/feedback", () => {
  const RUN_ID = "0123456789abcdef0123456789abcdef";

  function rate(body: unknown, userId: string | null = USER_ID) {
    return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/assistant/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  it("logs the rating with its run id and answers 204", async () => {
    const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);

    const res = await rate({ runId: RUN_ID, rating: "down" });

    expect(res.status).toBe(204);
    expect(info).toHaveBeenCalledWith(
      { workspaceId: WORKSPACE_ID, userId: USER_ID, runId: RUN_ID, rating: "down" },
      "Assistant feedback",
    );
  });

  it("rejects a malformed rating with 400", async () => {
    for (const body of [{ runId: "nope", rating: "up" }, { runId: RUN_ID, rating: "meh" }, { runId: RUN_ID }]) {
      expect((await rate(body)).status).toBe(400);
    }
  });

  it("answers 401 without a login and 404 to a non-member", async () => {
    expect((await rate({ runId: RUN_ID, rating: "up" }, null)).status).toBe(401);

    vi.spyOn(membershipRepository, "findMembership").mockResolvedValue(null);
    expect((await rate({ runId: RUN_ID, rating: "up" })).status).toBe(404);
  });
});
