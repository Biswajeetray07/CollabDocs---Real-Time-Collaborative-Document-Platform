import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { logger } from "../lib/logger.js";

// SEC-07 at the HTTP boundary: the real app and middleware order. Every response must carry
// the four security headers, never X-Powered-By, and (deliberately, for now) no HSTS.
// The CORS allowlist is pinned so the preflight does not depend on the local .env, and Prisma
// is mocked so no request needs a database.
const { ALLOWED_ORIGIN } = vi.hoisted(() => ({ ALLOWED_ORIGIN: "http://localhost:5173" }));

vi.mock("../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/env.js")>();
  return {
    ...actual,
    env: { ...actual.env, CORS_ALLOWED_ORIGINS: [ALLOWED_ORIGIN] },
  };
});

vi.mock("../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

const EXPECTED_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
} as const;

let server: http.Server;
let port: number;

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
        headers:
          body === undefined
            ? headers
            : { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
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

/** The SEC-07 contract that every response must satisfy. */
function expectSecurityHeaders(res: RawResponse): void {
  for (const [name, value] of Object.entries(EXPECTED_SECURITY_HEADERS)) {
    expect(res.headers[name], name).toBe(value);
  }
  expect(res.headers["x-powered-by"]).toBeUndefined();
  // HSTS is deliberately deferred to the TLS terminator (deployment not defined in the repo)
  expect(res.headers["strict-transport-security"]).toBeUndefined();
}

beforeAll(async () => {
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Security headers on every response (SEC-07)", () => {
  it("GET /health (200)", async () => {
    const res = await send("GET", "/health");

    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: "ok" });
    expectSecurityHeaders(res);
  });

  it("unknown route (404)", async () => {
    const res = await send("GET", "/no-such-route");

    expect(res.status).toBe(404);
    expect(JSON.parse(res.body)).toEqual({
      success: false,
      error: { message: "Route not found: GET /no-such-route", statusCode: 404 },
    });
    expectSecurityHeaders(res);
  });

  it("malformed JSON body (400 from the body parser)", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await send(
      "POST",
      "/api/auth/login",
      { "Content-Type": "application/json" },
      '{"email":"user@example.com"',
    );

    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toEqual({
      success: false,
      error: { message: "Malformed JSON request body", statusCode: 400 },
    });
    expectSecurityHeaders(res);
  });

  it("request validation error (400 from the error handler)", async () => {
    const res = await send(
      "POST",
      "/api/auth/login",
      { "Content-Type": "application/json" },
      JSON.stringify({ email: "not-an-email", password: "x" }),
    );

    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error.message).toBe("Validation failed");
    expectSecurityHeaders(res);
  });

  it("protected route without authentication (401)", async () => {
    const res = await send("GET", "/api/notifications");

    expect(res.status).toBe(401);
    expect(JSON.parse(res.body)).toEqual({
      success: false,
      error: { message: "Authorization header is missing", statusCode: 401 },
    });
    expectSecurityHeaders(res);
  });

  it("allowed-origin CORS preflight (204) keeps its CORS headers", async () => {
    const res = await send("OPTIONS", "/api/notifications", {
      Origin: ALLOWED_ORIGIN,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "Authorization",
    });

    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
    expect(res.headers["access-control-allow-methods"]).toBe("GET,HEAD,POST,PUT,PATCH,DELETE");
    expect(res.headers["access-control-allow-headers"]).toBe("Content-Type,Authorization");
    expect(res.headers["access-control-max-age"]).toBe("600");
    expectSecurityHeaders(res);
  });
});
