import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { Prisma } from "../../generated/prisma/client.js";
import { syncConnectedUserName } from "./user.socket-sync.js";

// Real route, authenticate middleware, validation, controller, service and DTO mapping.
// Only the database client (and the socket refresh, which needs a Socket.IO server) is mocked.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn(), update: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./user.socket-sync.js", () => ({
  syncConnectedUserName: vi.fn(),
}));

const mockFindUnique = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockUpdate = vi.mocked(prisma.user.update) as unknown as ReturnType<typeof vi.fn>;
const mockSync = vi.mocked(syncConnectedUserName);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const CREATED_AT = new Date("2026-10-01T09:30:00.000Z");

/** Database row as returned to authenticate, including fields that must never leak. */
function userRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    email: "member@example.com",
    name: "Member Name",
    isEmailVerified: true,
    createdAt: CREATED_AT,
    passwordHash: "$2b$10$should-never-be-returned",
    tokenVersion: 0,
    ...overrides,
  };
}

let server: http.Server;
let baseUrl: string;

function getMe(headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}/api/users/me`, { headers });
}

function patchMe(body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}/api/users/me`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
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
});

describe("GET /api/users/me", () => {
  it("returns 200 with the authenticated user's profile in the standard envelope", async () => {
    mockFindUnique.mockResolvedValue(userRecord());

    const res = await getMe(authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: {
        id: USER_ID,
        email: "member@example.com",
        name: "Member Name",
        isEmailVerified: true,
        createdAt: CREATED_AT.toISOString(),
      },
    });
    expect(Object.keys(body.data).sort()).toEqual(
      ["createdAt", "email", "id", "isEmailVerified", "name"],
    );
  });

  it("never exposes passwordHash or tokenVersion, even when the database row contains them", async () => {
    mockFindUnique.mockResolvedValue(userRecord({ tokenVersion: 0 }));

    const res = await getMe(authHeader());
    const raw = await res.text();
    const body = JSON.parse(raw);

    expect(res.status).toBe(200);
    expect(body.data).not.toHaveProperty("passwordHash");
    expect(body.data).not.toHaveProperty("tokenVersion");
    expect(raw).not.toContain("should-never-be-returned");
    expect(raw).not.toContain("tokenVersion");
  });

  it("returns name: null for a user without a name", async () => {
    mockFindUnique.mockResolvedValue(userRecord({ name: null }));

    const res = await getMe(authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toHaveProperty("name", null);
  });

  it("rejects a request without an access token with 401 and does not touch the database", async () => {
    const res = await getMe();
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body).toEqual({
      success: false,
      error: { message: "Authorization header is missing", statusCode: 401 },
    });
    expect(mockFindUnique).not.toHaveBeenCalled();
  });

  it("performs exactly one user lookup (authenticate's); the service maps req.user without re-querying", async () => {
    mockFindUnique.mockResolvedValue(userRecord());

    const res = await getMe(authHeader());

    expect(res.status).toBe(200);
    expect(mockFindUnique).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID } }),
    );
  });
});

describe("PATCH /api/users/me", () => {
  beforeEach(() => {
    mockFindUnique.mockResolvedValue(userRecord());
    mockSync.mockResolvedValue(undefined);
  });

  it("updates the trimmed name and returns the profile in the standard envelope", async () => {
    mockUpdate.mockResolvedValue(userRecord({ name: "New Name" }));

    const res = await patchMe({ name: "  New Name  " }, authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: {
        id: USER_ID,
        email: "member@example.com",
        name: "New Name",
        isEmailVerified: true,
        createdAt: CREATED_AT.toISOString(),
      },
    });
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: USER_ID }, data: { name: "New Name" } }),
    );
    expect(mockSync).toHaveBeenCalledWith(USER_ID, "New Name");
  });

  it("never exposes passwordHash or tokenVersion in the response", async () => {
    mockUpdate.mockResolvedValue(userRecord({ name: "New Name" }));

    const res = await patchMe({ name: "New Name" }, authHeader());
    const raw = await res.text();

    expect(res.status).toBe(200);
    expect(raw).not.toContain("should-never-be-returned");
    expect(raw).not.toContain("tokenVersion");
  });

  it.each([
    ["a name that is too short", { name: "A" }],
    ["a missing name", {}],
    ["an attempt to change the email", { name: "New Name", email: "other@example.com" }],
  ])("rejects %s with 400 and writes nothing", async (_label, payload) => {
    const res = await patchMe(payload, authHeader());
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Validation failed");
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSync).not.toHaveBeenCalled();
  });

  it("rejects a request without an access token with 401 and writes nothing", async () => {
    const res = await patchMe({ name: "New Name" });

    expect(res.status).toBe(401);
    expect(mockFindUnique).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("returns 404 User not found when the account is deleted between authentication and the write", async () => {
    mockUpdate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("No record was found for an update.", {
        code: "P2025",
        clientVersion: "7.10.0",
      }),
    );

    const res = await patchMe({ name: "New Name" }, authHeader());
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body).toEqual({
      success: false,
      error: { message: "User not found", statusCode: 404 },
    });
    expect(mockSync).not.toHaveBeenCalled();
  });
});
