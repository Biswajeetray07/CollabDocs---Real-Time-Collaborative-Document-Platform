import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";

// Real route, authenticate middleware, controller, service and DTO mapping.
// Only the database client is mocked, so authenticate can load the user.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

const mockFindUnique = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;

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
