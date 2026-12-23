import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";

// Real route, authenticate middleware, query validation, controller, service, repository and
// DTO mapping. Only the database client is mocked.
vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    documentVisit: { findMany: vi.fn() },
  };
  return { prisma: client, default: client };
});

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockFindVisits = vi.mocked(prisma.documentVisit.findMany) as unknown as ReturnType<
  typeof vi.fn
>;

const USER_ID = "00000000-0000-4000-8000-000000000001";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000010";
const OPENED_AT = new Date("2026-12-17T10:00:00.000Z");
const UPDATED_AT = new Date("2026-12-17T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

let server: http.Server;
let baseUrl: string;

function getRecent(query = "", headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}/api/documents/recent${query}`, { headers });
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
    createdAt: CREATED_AT,
    tokenVersion: 0,
  });
});

describe("GET /api/documents/recent", () => {
  it("returns the user's recent documents in the standard envelope", async () => {
    mockFindVisits.mockResolvedValue([
      {
        lastOpenedAt: OPENED_AT,
        document: {
          id: DOCUMENT_ID,
          name: "Roadmap",
          type: "ROADMAP",
          workspaceId: "ws-1",
          folderId: null,
          createdAt: CREATED_AT,
          updatedAt: UPDATED_AT,
          workspace: { id: "ws-1", name: "Product" },
        },
      },
    ]);

    const res = await getRecent("", authHeader());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: [
        {
          id: DOCUMENT_ID,
          name: "Roadmap",
          type: "ROADMAP",
          workspaceId: "ws-1",
          workspaceName: "Product",
          folderId: null,
          createdAt: CREATED_AT.toISOString(),
          updatedAt: UPDATED_AT.toISOString(),
          lastOpenedAt: OPENED_AT.toISOString(),
        },
      ],
    });
  });

  it("scopes the query to the caller, their current workspaces, newest first, default limit 20", async () => {
    mockFindVisits.mockResolvedValue([]);

    const res = await getRecent("", authHeader());

    expect(res.status).toBe(200);
    expect(mockFindVisits).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: USER_ID,
          document: { workspace: { memberships: { some: { userId: USER_ID } } } },
        },
        orderBy: [{ lastOpenedAt: "desc" }, { documentId: "asc" }],
        take: 20,
      }),
    );
  });

  it("passes a valid limit through", async () => {
    mockFindVisits.mockResolvedValue([]);

    const res = await getRecent("?limit=5", authHeader());

    expect(res.status).toBe(200);
    expect(mockFindVisits).toHaveBeenCalledWith(expect.objectContaining({ take: 5 }));
  });

  it.each(["0", "51", "abc"])("rejects limit=%s with 400 without querying", async (limit) => {
    const res = await getRecent(`?limit=${limit}`, authHeader());
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(mockFindVisits).not.toHaveBeenCalled();
  });

  it("rejects a request without an access token with 401", async () => {
    const res = await getRecent();

    expect(res.status).toBe(401);
    expect(mockFindVisits).not.toHaveBeenCalled();
  });
});
