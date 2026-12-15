import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../app.js";
import { logger } from "../lib/logger.js";

// REL-02 at the HTTP boundary: the real app, express.json({ limit: "500kb" }), real routes,
// validation middleware and the global error handler. Every request here fails in the body
// parser or in validation, so nothing reaches a controller or the database; Prisma is mocked
// only so importing the app never needs a database.
vi.mock("../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

const LOGIN_PATH = "/api/auth/login";

let server: http.Server;
let baseUrl: string;
let port: number;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function post(path: string, body: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });
  return { status: res.status, body: await res.json() };
}

function errorBody(message: string, statusCode: number) {
  return { success: false, error: { message, statusCode } };
}

describe("Request-body parser errors at the HTTP boundary (REL-02)", () => {
  it("malformed JSON returns 400 with the fixed message and no parser details", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await post(LOGIN_PATH, '{"email":"user@example.com","password":"hunter2-secret"');

    expect(res).toEqual({ status: 400, body: errorBody("Malformed JSON request body", 400) });
    expect(JSON.stringify(res.body)).not.toContain("hunter2-secret");
  });

  it("a valid JSON primitive rejected by strict mode returns 400", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await post(LOGIN_PATH, '"just a string"');

    expect(res).toEqual({ status: 400, body: errorBody("Malformed JSON request body", 400) });
  });

  it("valid JSON above the 500kb limit returns 413", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const oversized = JSON.stringify({ email: "user@example.com", password: "x".repeat(600 * 1024) });

    const res = await post(LOGIN_PATH, oversized);

    expect(res).toEqual({ status: 413, body: errorBody("Request body too large", 413) });
  });

  it("an unsupported Content-Encoding returns 415", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await post(LOGIN_PATH, "{}", { "Content-Encoding": "x-unsupported" });

    expect(res).toEqual({ status: 415, body: errorBody("Unsupported content encoding", 415) });
  });

  it("an unsupported charset returns 415", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await post(LOGIN_PATH, "{}", { "Content-Type": "application/json; charset=iso-8859-1" });

    expect(res).toEqual({ status: 415, body: errorBody("Unsupported character set", 415) });
  });

  it("an upload aborted mid-body is mapped to request.aborted (the client is gone, so the outcome is observed in the safe log entry)", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    // Resolves once the server has parsed the request headers and the body parser is reading
    const requestArrived = new Promise<void>((resolve) => server.once("request", () => resolve()));

    const clientRequest = http.request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: LOGIN_PATH,
      headers: { "Content-Type": "application/json", "Content-Length": "1000" },
    });
    clientRequest.on("error", () => {
      // Expected: the client destroys its own socket
    });
    clientRequest.write('{"email":"user@example.com","password":"hunter2-secret"');
    await requestArrived;
    clientRequest.destroy();

    await vi.waitFor(
      () =>
        expect(warn).toHaveBeenCalledWith(
          { parserErrorType: "request.aborted", method: "POST", path: LOGIN_PATH },
          "Rejected request body",
        ),
      { timeout: 10_000, interval: 50 },
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hunter2-secret");
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("valid JSON that fails the schema still returns the existing validation response", async () => {
    const res = await post(LOGIN_PATH, "{}");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: {
        message: "Validation failed",
        statusCode: 400,
        details: expect.arrayContaining([
          expect.objectContaining({ field: "email" }),
          expect.objectContaining({ field: "password" }),
        ]),
      },
    });
  });

  it("malformed JSON on an unknown route still returns 400 (the parser runs before routing)", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);

    const res = await post("/api/this-route-does-not-exist", '{"broken":');

    expect(res).toEqual({ status: 400, body: errorBody("Malformed JSON request body", 400) });
  });
});
