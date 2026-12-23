import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { assistantChatRepository } from "./assistant-chats.repository.js";

// Saved assistant chats over HTTP: real app, authenticate and validation. The database client,
// the membership lookup and the chat queries are mocked (see the integration test for those).

vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;

const USER_ID = "00000000-0000-4000-8000-00000000000a";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
const CHAT_ID = "00000000-0000-4000-8000-000000000030";
const OWNER = { workspaceId: WORKSPACE_ID, userId: USER_ID };

const CHAT = {
  title: "Summarise this document",
  messages: [{ id: "m1", role: "user", content: "Summarise this document" }],
  revision: 0,
};

let server: http.Server;
let baseUrl: string;

function call(method: string, path = "", body?: unknown, userId: string | null = USER_ID) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/assistant/chats${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(userId ? { Authorization: `Bearer ${signAccessToken({ userId })}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeAll(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.restoreAllMocks();
  mockFindUser.mockImplementation(async ({ where }: { where: { id: string } }) => ({
    id: where.id,
    email: `${where.id}@example.com`,
    name: "Member",
    isEmailVerified: true,
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    tokenVersion: 0,
  }));
  vi.spyOn(membershipRepository, "findMembership").mockResolvedValue({ role: "VIEWER" } as never);
});

describe("/api/workspaces/:workspaceId/assistant/chats", () => {
  it("lists the caller's own chats", async () => {
    const list = vi.spyOn(assistantChatRepository, "list").mockResolvedValue([]);

    const res = await call("GET");

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([]);
    expect(list).toHaveBeenCalledWith(OWNER);
  });

  it("answers 404 for a chat that is not the caller's", async () => {
    vi.spyOn(assistantChatRepository, "find").mockResolvedValue(null);

    expect((await call("GET", `/${CHAT_ID}`)).status).toBe(404);
  });

  it("saves the messages as they were sent and answers with the new revision", async () => {
    const save = vi.spyOn(assistantChatRepository, "save").mockResolvedValue(1);

    const res = await call("PUT", `/${CHAT_ID}`, CHAT);

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ revision: 1 });
    expect(save).toHaveBeenCalledWith(CHAT_ID, OWNER, CHAT);
  });

  it("answers 409 when another tab saved the chat first", async () => {
    vi.spyOn(assistantChatRepository, "save").mockResolvedValue(null);

    expect((await call("PUT", `/${CHAT_ID}`, { ...CHAT, revision: 3 })).status).toBe(409);
  });

  it("rejects a malformed chat with 400", async () => {
    const save = vi.spyOn(assistantChatRepository, "save").mockResolvedValue(1);
    const tooMany = Array.from({ length: 201 }, (_, i) => ({ id: `m${i}`, role: "user" }));

    for (const body of [
      { ...CHAT, title: " " },
      { ...CHAT, messages: [] },
      { ...CHAT, messages: tooMany },
      { ...CHAT, messages: [{ id: "m1", role: "system" }] },
      { ...CHAT, revision: -1 },
      { ...CHAT, userId: "someone-else" },
    ]) {
      expect((await call("PUT", `/${CHAT_ID}`, body)).status).toBe(400);
    }
    expect((await call("PUT", "/not-a-uuid", CHAT)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("deletes a chat", async () => {
    const remove = vi.spyOn(assistantChatRepository, "remove").mockResolvedValue();

    expect((await call("DELETE", `/${CHAT_ID}`)).status).toBe(204);
    expect(remove).toHaveBeenCalledWith(CHAT_ID, OWNER);
  });

  it("answers 401 without a login and 404 to someone who is not a member", async () => {
    const list = vi.spyOn(assistantChatRepository, "list").mockResolvedValue([]);
    expect((await call("GET", "", undefined, null)).status).toBe(401);

    vi.spyOn(membershipRepository, "findMembership").mockResolvedValue(null);
    expect((await call("GET")).status).toBe(404);
    expect((await call("PUT", `/${CHAT_ID}`, CHAT)).status).toBe(404);
    expect((await call("DELETE", `/${CHAT_ID}`)).status).toBe(404);
    expect(list).not.toHaveBeenCalled();
  });
});
