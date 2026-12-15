import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { logger } from "../lib/logger.js";
import { authRepository } from "../modules/auth/auth.repository.js";
import { hashPassword } from "../lib/password.js";
import type { Session, User } from "../generated/prisma/client.js";

// API-01 at the HTTP boundary: the real app, middleware order, routes, authentication and
// error handler. Only the CORS allowlist is pinned (so the result does not depend on the
// local .env), and persistence and email are mocked so no request needs a database.
const { ALLOWED_ORIGIN, SECOND_ALLOWED_ORIGIN } = vi.hoisted(() => ({
  ALLOWED_ORIGIN: "http://localhost:5173",
  SECOND_ALLOWED_ORIGIN: "https://app.example.com",
}));

vi.mock("../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/env.js")>();
  return {
    ...actual,
    env: { ...actual.env, CORS_ALLOWED_ORIGINS: [ALLOWED_ORIGIN, SECOND_ALLOWED_ORIGIN] },
  };
});

vi.mock("../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("../modules/auth/auth.repository.js", () => ({
  authRepository: {
    findUserByEmail: vi.fn(),
    createSession: vi.fn(),
    findSessionByTokenHash: vi.fn(),
    rotateSession: vi.fn(),
    revokeAllUserSessions: vi.fn(),
    revokeSessionByTokenHash: vi.fn(),
  },
}));

vi.mock("../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

const mockAuthRepo = vi.mocked(authRepository);

const EMAIL = "user@example.com";
const PASSWORD = "correct-password";
const USER_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_PATH = "/api/workspaces/11111111-1111-4111-8111-111111111111";

let server: http.Server;
let port: number;
let passwordHash: string;

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** Raw HTTP request, so Origin and the preflight headers can be set exactly. */
function send(
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: body === undefined ? headers : { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
      },
      (response) => {
        let data = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (data += chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body: data }),
        );
      },
    );
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

function preflight(path: string, origin: string, method: string, requestHeaders?: string) {
  return send("OPTIONS", path, {
    Origin: origin,
    "Access-Control-Request-Method": method,
    ...(requestHeaders ? { "Access-Control-Request-Headers": requestHeaders } : {}),
  });
}

function login(headers: Record<string, string> = {}) {
  return send(
    "POST",
    "/api/auth/login",
    { "Content-Type": "application/json", ...headers },
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
  );
}

function corsHeaderNames(res: RawResponse): string[] {
  return Object.keys(res.headers).filter((name) => name.startsWith("access-control-"));
}

function varyValues(res: RawResponse): string[] {
  const vary = res.headers.vary;
  return (Array.isArray(vary) ? vary.join(",") : (vary ?? ""))
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

function refreshCookies(res: RawResponse): string[] {
  return (res.headers["set-cookie"] ?? []).filter((cookie) => cookie.startsWith("refreshToken="));
}

/** The headers an allowed origin must receive on every actual (non-preflight) response. */
function expectAllowedCorsHeaders(res: RawResponse, origin = ALLOWED_ORIGIN) {
  expect(res.headers["access-control-allow-origin"]).toBe(origin);
  expect(res.headers["access-control-allow-credentials"]).toBe("true");
  expect(res.headers["access-control-expose-headers"]).toBe("Retry-After");
  expect(varyValues(res)).toContain("origin");
}

function makeUser(): User {
  const created = new Date("2026-10-01T00:00:00.000Z");
  return {
    id: USER_ID,
    email: EMAIL,
    passwordHash,
    name: "Test User",
    isEmailVerified: true,
    tokenVersion: 0,
    verifiedAt: created,
    createdAt: created,
    updatedAt: created,
  };
}

function makeSession(): Session {
  const now = new Date();
  return {
    id: "00000000-0000-4000-8000-000000000002",
    userId: USER_ID,
    tokenHash: "created",
    userAgent: null,
    ipAddress: null,
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthRepo.findUserByEmail.mockResolvedValue(makeUser());
  mockAuthRepo.createSession.mockResolvedValue(makeSession());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("REST CORS policy (API-01)", () => {
  describe("allowed origins", () => {
    it("receive their exact Access-Control-Allow-Origin, credentials and Vary: Origin", async () => {
      const res = await send("GET", "/health", { Origin: ALLOWED_ORIGIN });

      expect(res.status).toBe(200);
      expectAllowedCorsHeaders(res);
    });

    it("each listed origin receives its own value, never another listed origin or a wildcard", async () => {
      const res = await send("GET", "/health", { Origin: SECOND_ALLOWED_ORIGIN });

      expect(res.headers["access-control-allow-origin"]).toBe(SECOND_ALLOWED_ORIGIN);
      expect(res.headers["access-control-allow-origin"]).not.toBe("*");
    });
  });

  describe("untrusted origins", () => {
    it.each([
      ["an untrusted site", "https://evil.example"],
      ["the null origin", "null"],
      ["a different port", "http://localhost:5174"],
      ["a suffix attack", "http://localhost:5173.evil.example"],
      ["a different scheme", "https://localhost:5173"],
    ])("%s (%s) receives no CORS headers at all", async (_label, origin) => {
      const res = await send("GET", "/health", { Origin: origin });

      // The request itself is still served (CORS is enforced by the browser), but without
      // any permission headers the browser refuses to expose the response.
      expect(res.status).toBe(200);
      expect(corsHeaderNames(res)).toEqual([]);
    });

    it("an untrusted preflight is not answered by CORS and grants nothing", async () => {
      const res = await preflight(WORKSPACE_PATH, "https://evil.example", "PATCH", "authorization, content-type");

      expect(corsHeaderNames(res)).toEqual([]);
      // It falls through to the existing route handling (authentication rejects it)
      expect(res.status).toBe(401);
    });

    it("the null origin cannot make a credentialed auth request readable", async () => {
      const res = await send("POST", "/api/auth/refresh", {
        Origin: "null",
        Cookie: "refreshToken=not-a-valid-token",
      });

      expect(res.status).toBe(401);
      expect(corsHeaderNames(res)).toEqual([]);
    });
  });

  describe("preflight", () => {
    it("is answered with 204 before authentication on a protected route", async () => {
      const res = await preflight(WORKSPACE_PATH, ALLOWED_ORIGIN, "PATCH", "authorization, content-type");

      // Without CORS first, authenticate would reject this preflight with 401
      expect(res.status).toBe(204);
      expect(res.body).toBe("");
      expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
      expect(varyValues(res)).toContain("origin");
    });

    it("advertises the required methods, headers and preflight cache lifetime", async () => {
      const res = await preflight(WORKSPACE_PATH, ALLOWED_ORIGIN, "DELETE", "authorization");

      expect(res.headers["access-control-allow-methods"]).toBe("GET,HEAD,POST,PUT,PATCH,DELETE");
      expect(res.headers["access-control-allow-headers"]).toBe("Content-Type,Authorization");
      expect(res.headers["access-control-max-age"]).toBe("600");
    });

    it("is answered for the cookie-based auth endpoints", async () => {
      const res = await preflight("/api/auth/refresh", ALLOWED_ORIGIN, "POST", "content-type");

      expect(res.status).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("does not grant request headers outside the allowlist", async () => {
      const res = await preflight(WORKSPACE_PATH, ALLOWED_ORIGIN, "PATCH", "authorization, x-custom-header");

      const allowed = (res.headers["access-control-allow-headers"] ?? "").toLowerCase();
      expect(allowed).toBe("content-type,authorization");
      expect(allowed).not.toContain("x-custom-header");
      // The requested headers are not reflected back
      expect(varyValues(res)).not.toContain("access-control-request-headers");
    });
  });

  describe("requests without an Origin header", () => {
    it("keep the existing behavior and receive no CORS headers", async () => {
      const res = await send("GET", "/health");

      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ status: "ok" });
      expect(corsHeaderNames(res)).toEqual([]);
      expect(varyValues(res)).not.toContain("origin");
    });

    it("a plain OPTIONS request keeps the existing route handling", async () => {
      const res = await send("OPTIONS", "/api/auth/login");

      expect(corsHeaderNames(res)).toEqual([]);
      expect(res.status).not.toBe(204);
    });

    it("login still sets the refresh cookie", async () => {
      const res = await login();

      expect(res.status).toBe(200);
      expect(refreshCookies(res)).toHaveLength(1);
      expect(corsHeaderNames(res)).toEqual([]);
    });
  });

  describe("credentialed auth requests", () => {
    it("login from an allowed origin keeps its Set-Cookie behavior and receives CORS headers", async () => {
      const res = await login({ Origin: ALLOWED_ORIGIN });

      expect(res.status).toBe(200);
      expectAllowedCorsHeaders(res);
      const [cookie] = refreshCookies(res);
      expect(cookie).toBeDefined();
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Lax");
      expect(cookie).toContain("Path=/api/auth");
    });

    it("a rejected refresh still carries CORS headers, so the browser can read the 401", async () => {
      const res = await send("POST", "/api/auth/refresh", {
        Origin: ALLOWED_ORIGIN,
        Cookie: "refreshToken=not-a-valid-token",
      });

      expect(res.status).toBe(401);
      expect(JSON.parse(res.body)).toEqual({
        success: false,
        error: { message: "Invalid or expired refresh token", statusCode: 401 },
      });
      expectAllowedCorsHeaders(res);
      // The existing cookie-clearing behavior for an unusable token is unchanged
      expect(refreshCookies(res)[0]?.startsWith("refreshToken=;")).toBe(true);
    });

    it("an unauthenticated protected request carries CORS headers on its 401", async () => {
      const res = await send("GET", WORKSPACE_PATH, { Origin: ALLOWED_ORIGIN });

      expect(res.status).toBe(401);
      expectAllowedCorsHeaders(res);
    });
  });

  describe("error responses", () => {
    it("a 503 exposes Retry-After to the allowed origin", async () => {
      vi.spyOn(logger, "error").mockImplementation(() => undefined);
      mockAuthRepo.findUserByEmail.mockRejectedValue(new Error("Connection terminated unexpectedly"));

      const res = await login({ Origin: ALLOWED_ORIGIN });

      expect(res.status).toBe(503);
      expect(res.headers["retry-after"]).toBe("2");
      expectAllowedCorsHeaders(res);
    });

    it("a REL-02 malformed JSON 400 keeps its CORS headers", async () => {
      vi.spyOn(logger, "warn").mockImplementation(() => undefined);

      const res = await send(
        "POST",
        "/api/auth/login",
        { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" },
        '{"email":',
      );

      expect(res.status).toBe(400);
      expect(JSON.parse(res.body)).toEqual({
        success: false,
        error: { message: "Malformed JSON request body", statusCode: 400 },
      });
      expectAllowedCorsHeaders(res);
    });

    it("an unknown route's 404 keeps its CORS headers", async () => {
      // Outside /api: the invitation router is mounted at /api with router.use(authenticate),
      // so an unknown /api/* path is rejected with 401 before reaching the 404 handler.
      const res = await send("GET", "/this-route-does-not-exist", { Origin: ALLOWED_ORIGIN });

      expect(res.status).toBe(404);
      expectAllowedCorsHeaders(res);
    });
  });
});
