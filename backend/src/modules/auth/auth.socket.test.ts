import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Socket } from "socket.io";
import {
  AUTH_RENEW_MIN_INTERVAL_MS,
  registerAuthRenewSocketHandler,
  type AuthRenewDependencies,
} from "./auth.socket.js";
import { setupSocketExpiration } from "../../middleware/socket-auth.middleware.js";

vi.mock("../../middleware/socket-auth.middleware.js", () => ({
  setupSocketExpiration: vi.fn(),
}));

const USER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";
const NOW_MS = Date.UTC(2026, 11, 16, 12, 0, 0);
const NOW_SEC = Math.floor(NOW_MS / 1000);

type Handler = (payload: unknown, ack?: unknown) => Promise<void>;

function makeSocket() {
  const handlers = new Map<string, Handler>();
  const socket = {
    id: "socket-1",
    connected: true,
    data: { userId: USER_ID, tokenExp: NOW_SEC + 60 } as Record<string, unknown>,
    on: vi.fn((event: string, handler: Handler) => {
      handlers.set(event, handler);
    }),
  };
  return {
    socket,
    /** Emits auth:renew and resolves with the acknowledgement. */
    async renew(payload: unknown): Promise<any> {
      let response: unknown;
      await handlers.get("auth:renew")!(payload, (r: unknown) => {
        response = r;
      });
      return response;
    },
  };
}

let now: number;
let deps: AuthRenewDependencies & {
  verify: ReturnType<typeof vi.fn>;
  findUser: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();
  now = NOW_MS;
  deps = {
    verify: vi.fn(() => ({ userId: USER_ID, exp: NOW_SEC + 900, tv: 2 })),
    findUser: vi.fn(async () => ({ id: USER_ID, tokenVersion: 2 })),
    now: () => now,
  };
});

function setup() {
  const client = makeSocket();
  registerAuthRenewSocketHandler(client.socket as unknown as Socket, deps);
  return client;
}

describe("auth:renew", () => {
  it("accepts a valid token for the same user and replaces the expiry timer", async () => {
    const { socket, renew } = setup();

    const response = await renew({ token: "  new-token  " });

    expect(response).toEqual({ success: true, data: { expiresAt: NOW_SEC + 900 } });
    expect(deps.verify).toHaveBeenCalledWith("new-token");
    expect(socket.data.tokenExp).toBe(NOW_SEC + 900);
    expect(setupSocketExpiration).toHaveBeenCalledWith(socket);
  });

  it("rejects an invalid or expired token and keeps the current expiry", async () => {
    const { socket, renew } = setup();
    deps.verify.mockImplementation(() => {
      throw new Error("jwt expired");
    });

    const response = await renew({ token: "bad" });

    expect(response).toMatchObject({ success: false, error: { code: "UNAUTHORIZED" } });
    expect(socket.data.tokenExp).toBe(NOW_SEC + 60);
    expect(setupSocketExpiration).not.toHaveBeenCalled();
  });

  it("rejects a token of another user", async () => {
    const { renew } = setup();
    deps.verify.mockReturnValue({ userId: OTHER_USER_ID, exp: NOW_SEC + 900, tv: 0 });

    expect(await renew({ token: "t" })).toMatchObject({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Token belongs to a different user" },
    });
    expect(setupSocketExpiration).not.toHaveBeenCalled();
  });

  it("rejects a revoked token (token version changed) and a deleted user", async () => {
    const { renew } = setup();
    deps.findUser.mockResolvedValueOnce({ id: USER_ID, tokenVersion: 3 });

    expect(await renew({ token: "t" })).toMatchObject({
      success: false,
      error: { code: "UNAUTHORIZED", message: "Access token has been revoked" },
    });

    now += AUTH_RENEW_MIN_INTERVAL_MS;
    deps.findUser.mockResolvedValueOnce(null);
    expect(await renew({ token: "t" })).toMatchObject({
      success: false,
      error: { code: "UNAUTHORIZED", message: "User no longer exists" },
    });
    expect(setupSocketExpiration).not.toHaveBeenCalled();
  });

  it("validates the payload", async () => {
    const { renew } = setup();

    expect(await renew({ token: "" })).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    now += AUTH_RENEW_MIN_INTERVAL_MS;
    expect(await renew({ token: "t", extra: 1 })).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it("allows one attempt per 10 seconds per socket", async () => {
    const { renew } = setup();

    expect(await renew({ token: "t" })).toMatchObject({ success: true });
    now += AUTH_RENEW_MIN_INTERVAL_MS - 1;
    expect(await renew({ token: "t" })).toMatchObject({ error: { code: "RATE_LIMITED" } });
    now += 1;
    expect(await renew({ token: "t" })).toMatchObject({ success: true });
    expect(deps.verify).toHaveBeenCalledTimes(2);
  });

  it("does not touch a socket that disconnected during the check", async () => {
    const { socket, renew } = setup();
    deps.findUser.mockImplementationOnce(async () => {
      socket.connected = false;
      return { id: USER_ID, tokenVersion: 2 };
    });

    const response = await renew({ token: "t" });

    expect(response).toBeUndefined();
    expect(socket.data.tokenExp).toBe(NOW_SEC + 60);
    expect(setupSocketExpiration).not.toHaveBeenCalled();
  });
});
