import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import jwt from "jsonwebtoken";
import type { Socket } from "socket.io";
import {
  socketAuthMiddleware,
  setupSocketExpiration,
  MAX_TIMER_DELAY_MS,
} from "./socket-auth.middleware.js";
import { userRepository } from "../modules/user/user.repository.js";
import { signAccessToken } from "../lib/jwt.js";
import { env } from "../config/env.js";
import type { AuthUser } from "../types/express.js";

describe("Socket Authentication & Token Expiration", () => {
  const USER_ID = "00000000-0000-4000-8000-000000000001";

  const mockUser: AuthUser = {
    id: USER_ID,
    email: "user@example.com",
    name: "Test User",
    isEmailVerified: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  // Database row as returned by userRepository.findById (includes tokenVersion)
  const mockDbUser = { ...mockUser, tokenVersion: 0 };

  let validToken: string;

  beforeEach(() => {
    vi.clearAllMocks();
    validToken = signAccessToken({ userId: USER_ID });
  });

  function createMockSocket(authToken?: unknown): {
    socket: Socket;
    disconnectMock: ReturnType<typeof vi.fn>;
    listeners: Record<string, ((...args: any[]) => void)[]>;
  } {
    const listeners: Record<string, ((...args: any[]) => void)[]> = {};
    const disconnectMock = vi.fn();

    const socket = {
      id: "mock-socket-id",
      handshake: {
        auth: authToken !== undefined ? { token: authToken } : {},
        headers: {},
      },
      data: {},
      disconnect: disconnectMock,
      on: vi.fn((event: string, callback: (...args: any[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(callback);
        return socket;
      }),
      once: vi.fn((event: string, callback: (...args: any[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(callback);
        return socket;
      }),
      off: vi.fn((event: string, callback: (...args: any[]) => void) => {
        if (listeners[event]) {
          listeners[event] = listeners[event].filter((cb) => cb !== callback);
        }
        return socket;
      }),
      emit: vi.fn(),
    } as unknown as Socket;

    return { socket, disconnectMock, listeners };
  }

  // =========================================================================
  // 1. Successful Authentication
  // =========================================================================
  describe("Successful Authentication", () => {
    it("1. connection succeeds with valid token and existing user", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue(mockDbUser);
      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith();
      expect(next).not.toHaveBeenCalledWith(expect.any(Error));
    });

    it("2. authenticated user is attached to socket.data.user", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue(mockDbUser);
      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(socket.data.user).toEqual(mockUser);
    });

    it("3. authenticated user ID is attached to socket.data.userId", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue(mockDbUser);
      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(socket.data.userId).toBe(USER_ID);
      expect(socket.data.tokenExp).toBeTypeOf("number");
    });

    it("does not expose tokenVersion on socket.data.user", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue({ ...mockUser, tokenVersion: 4 });
      const { socket } = createMockSocket(signAccessToken({ userId: USER_ID, tv: 4 }));
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith();
      expect(socket.data.user).toEqual(mockUser);
      expect(socket.data.user).not.toHaveProperty("tokenVersion");
    });
  });

  // =========================================================================
  // Token version (SEC-04)
  // =========================================================================
  describe("Token version revocation (SEC-04)", () => {
    it("rejects the handshake when the token's tv is older than the user's version", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue({ ...mockUser, tokenVersion: 1 });
      const { socket } = createMockSocket(signAccessToken({ userId: USER_ID, tv: 0 }));
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Access token has been revoked" }),
      );
      expect(socket.data.userId).toBeUndefined();
    });

    it("rejects a legacy token without tv after the version was incremented", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue({ ...mockUser, tokenVersion: 1 });
      const { socket } = createMockSocket(signAccessToken({ userId: USER_ID }));
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Access token has been revoked" }),
      );
    });

    it("accepts a legacy token without tv while the version is 0", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue(mockDbUser);
      const { socket } = createMockSocket(signAccessToken({ userId: USER_ID }));
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith();
    });
  });

  // =========================================================================
  // 2. Authentication Failures
  // =========================================================================
  describe("Authentication Failures", () => {
    it("4. rejects connection when token is missing", async () => {
      const { socket } = createMockSocket(undefined);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Authentication token is missing");
    });

    it("5. rejects connection when token is empty string or only whitespace", async () => {
      const { socket: socketEmpty } = createMockSocket("");
      const nextEmpty = vi.fn();

      await socketAuthMiddleware(socketEmpty, nextEmpty);

      expect(nextEmpty).toHaveBeenCalledWith(expect.any(Error));
      expect(nextEmpty.mock.calls[0][0].message).toBe("Authentication token cannot be empty");

      const { socket: socketWhitespace } = createMockSocket("   ");
      const nextWhitespace = vi.fn();

      await socketAuthMiddleware(socketWhitespace, nextWhitespace);

      expect(nextWhitespace).toHaveBeenCalledWith(expect.any(Error));
      expect(nextWhitespace.mock.calls[0][0].message).toBe("Authentication token cannot be empty");
    });

    it("6. rejects connection when token is not a string (e.g. number or object)", async () => {
      const { socket: socketNumber } = createMockSocket(12345);
      const nextNumber = vi.fn();

      await socketAuthMiddleware(socketNumber, nextNumber);

      expect(nextNumber).toHaveBeenCalledWith(expect.any(Error));
      expect(nextNumber.mock.calls[0][0].message).toBe("Authentication token must be a string");

      const { socket: socketObj } = createMockSocket({ token: "abc" });
      const nextObj = vi.fn();

      await socketAuthMiddleware(socketObj, nextObj);

      expect(nextObj).toHaveBeenCalledWith(expect.any(Error));
      expect(nextObj.mock.calls[0][0].message).toBe("Authentication token must be a string");
    });

    it("7. rejects connection when token is malformed or invalid signature", async () => {
      const { socket } = createMockSocket("invalid.jwt.token");
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Invalid access token");
    });

    it("8. rejects connection when access token is expired", async () => {
      const expiredToken = jwt.sign(
        { userId: USER_ID },
        env.JWT_ACCESS_SECRET,
        { expiresIn: "-5s" },
      );
      const { socket } = createMockSocket(expiredToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Access token has expired");
    });

    it("9. rejects connection when token is valid but user no longer exists in database", async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue(null);
      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("User no longer exists");
    });

    it("SEC-09: rejects a refresh-purpose token signed with the access secret as an invalid access token, before the user lookup", async () => {
      const findById = vi.spyOn(userRepository, "findById").mockResolvedValue(mockDbUser);
      // What a refresh token would look like if both secrets were identical
      const disguised = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_ACCESS_SECRET, {
        expiresIn: "7d",
      });
      const { socket } = createMockSocket(disguised);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Invalid access token");
      expect(findById).not.toHaveBeenCalled();
      expect((socket.data as Record<string, unknown>).userId).toBeUndefined();
    });
  });

  // =========================================================================
  // 3. Database Resilience & Retry Behavior
  // =========================================================================
  describe("Database Error Resilience", () => {
    it("10. recovers via single bounded retry when first query encounters transient connection error", async () => {
      const transientErr = new Error("Server has closed the connection");
      (transientErr as any).code = "P1017";
      (transientErr as any).cause = { kind: "ConnectionClosed" };

      const findSpy = vi
        .spyOn(userRepository, "findById")
        .mockRejectedValueOnce(transientErr)
        .mockResolvedValueOnce(mockDbUser);

      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(findSpy).toHaveBeenCalledTimes(2);
      expect(socket.data.user).toEqual(mockUser);
      expect(next).toHaveBeenCalledWith();
    });

    it("11. rejects connection with generic error when persistent database error occurs without leaking internals", async () => {
      const transientErr = new Error("Server has closed the connection");
      (transientErr as any).code = "P1017";

      const findSpy = vi
        .spyOn(userRepository, "findById")
        .mockRejectedValue(transientErr);

      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      // Exactly 2 attempts (initial + 1 bounded retry)
      expect(findSpy).toHaveBeenCalledTimes(2);
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Authentication service unavailable");
      // Must not leak internal SQL / error details
      expect(next.mock.calls[0][0].message).not.toContain("P1017");
      expect(next.mock.calls[0][0].message).not.toContain("Server has closed the connection");
    });

    it("does not retry permanent database errors (e.g. P1000) and fails fast with generic message", async () => {
      const permanentErr = new Error("Authentication failed against database server");
      (permanentErr as any).code = "P1000";

      const findSpy = vi
        .spyOn(userRepository, "findById")
        .mockRejectedValueOnce(permanentErr);

      const { socket } = createMockSocket(validToken);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(findSpy).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Authentication service unavailable");
    });
  });

  // =========================================================================
  // 4. Token Expiration Enforcement & Disconnection Lifecycle
  // =========================================================================
  describe("Token Expiration Lifecycle Enforcement", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("12. valid connection is forcibly disconnected when verified JWT expiration is reached", () => {
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      const expiresAtMs = now + 10_000; // 10 seconds in the future
      socket.data.tokenExp = Math.floor(expiresAtMs / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      // Advance by 9 seconds: socket remains connected
      vi.advanceTimersByTime(9_000);
      expect(disconnectMock).not.toHaveBeenCalled();

      // Advance by remaining 1.5 seconds: token expires and socket.disconnect(true) is invoked
      vi.advanceTimersByTime(1_500);
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it("13. rejects already-expired token during authentication middleware verification", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      // Construct token expired 10 seconds ago
      const token = jwt.sign(
        { userId: USER_ID, exp: nowSec - 10, iat: nowSec - 20 },
        env.JWT_ACCESS_SECRET,
      );

      const { socket } = createMockSocket(token);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Access token has expired");
    });

    it("14. rejects token missing valid expiration claim", async () => {
      // Token signed without expiration (no exp claim)
      const tokenNoExp = jwt.sign(
        { userId: USER_ID, typ: "access" },
        env.JWT_ACCESS_SECRET,
      );

      const { socket } = createMockSocket(tokenNoExp);
      const next = vi.fn();

      await socketAuthMiddleware(socket, next);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(next.mock.calls[0][0].message).toBe("Invalid access token");
    });

    it("15. cleans up expiration timer when socket disconnects before token expires", () => {
      const clearTimeoutSpy = vi.spyOn(global, "clearTimeout");
      const { socket, listeners } = createMockSocket(validToken);
      const now = Date.now();
      socket.data.tokenExp = Math.floor((now + 60_000) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      expect(listeners["disconnect"]).toBeDefined();
      expect(listeners["disconnect"].length).toBeGreaterThan(0);

      // Trigger disconnect event (e.g. client closed browser)
      listeners["disconnect"].forEach((fn) => fn("client namespace disconnect"));

      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
    });

    it("immediately disconnects socket in setupSocketExpiration if remainingMs is zero or negative", () => {
      const { socket, disconnectMock } = createMockSocket(validToken);
      const nowSec = Math.floor(Date.now() / 1000);
      socket.data.tokenExp = nowSec - 5; // In the past
      socket.data.userId = USER_ID;

      const timer = setupSocketExpiration(socket);

      expect(timer).toBeNull();
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    // -----------------------------------------------------------------------
    // Focused Timer Reliability Tests
    // -----------------------------------------------------------------------

    it("handles normal 15-minute token expiration without premature disconnect", () => {
      // Ensure fake clock starts at an exact second boundary (0 ms remainder)
      vi.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
      const { socket, disconnectMock } = createMockSocket(validToken);
      const nowSec = Math.floor(Date.now() / 1000);
      const FIFTEEN_MINUTES_SEC = 15 * 60;
      const FIFTEEN_MINUTES_MS = FIFTEEN_MINUTES_SEC * 1000;

      socket.data.tokenExp = nowSec + FIFTEEN_MINUTES_SEC;
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      // Advance by 14 minutes and 59 seconds: socket must remain connected
      vi.advanceTimersByTime(FIFTEEN_MINUTES_MS - 1_000);
      expect(disconnectMock).not.toHaveBeenCalled();

      // Advance final second (15 minutes elapsed total): socket must disconnect
      vi.advanceTimersByTime(1_000);
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it("bounds timer delay to MAX_TIMER_DELAY_MS when token lifetime exceeds Node.js maximum delay", () => {
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      // Lifetime of 3,000,000,000 ms (~34.7 days), greater than MAX_TIMER_DELAY_MS (2,147,483,647 ms)
      const tokenLifetimeMs = 3_000_000_000;
      socket.data.tokenExp = Math.floor((now + tokenLifetimeMs) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      expect(setTimeoutSpy).toHaveBeenCalled();
      const lastCallDelay = setTimeoutSpy.mock.calls[setTimeoutSpy.mock.calls.length - 1][1];
      expect(lastCallDelay).toBe(MAX_TIMER_DELAY_MS);
      expect(lastCallDelay).toBeLessThanOrEqual(MAX_TIMER_DELAY_MS);
      expect(disconnectMock).not.toHaveBeenCalled();
    });

    it("rechecks remaining lifetime after a bounded interval and reschedules timer", () => {
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      const extraMs = 60_000; // 1 minute beyond MAX_TIMER_DELAY_MS
      socket.data.tokenExp = Math.floor((now + MAX_TIMER_DELAY_MS + extraMs) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      // Advance through first bounded interval
      vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);

      // Not disconnected yet
      expect(disconnectMock).not.toHaveBeenCalled();

      // A second timer should now be scheduled for the remaining ~60 seconds
      const latestCallDelay = setTimeoutSpy.mock.calls[setTimeoutSpy.mock.calls.length - 1][1];
      expect(latestCallDelay).toBeLessThanOrEqual(extraMs);
      expect(latestCallDelay).toBeGreaterThan(0);
    });

    it("disconnects at the actual verified expiration time after multiple intervals", () => {
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      const extraMs = 120_000; // 2 minutes beyond MAX_TIMER_DELAY_MS
      const totalMs = MAX_TIMER_DELAY_MS + extraMs;
      socket.data.tokenExp = Math.floor((now + totalMs) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      // Advance first interval
      vi.advanceTimersByTime(MAX_TIMER_DELAY_MS);
      expect(disconnectMock).not.toHaveBeenCalled();

      // Advance extraMs - 1 second: still not disconnected
      vi.advanceTimersByTime(extraMs - 1_000);
      expect(disconnectMock).not.toHaveBeenCalled();

      // Advance final 1 second: exact total expiration reached
      vi.advanceTimersByTime(1_000);
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it("immediately disconnects socket on invalid expiration values (non-number, non-finite, non-positive)", () => {
      const invalidValues = [
        undefined,
        null,
        "1730000000",
        NaN,
        Infinity,
        -Infinity,
        0,
        -500,
        {},
        [],
        true,
      ];

      for (const invalidExp of invalidValues) {
        const { socket, disconnectMock } = createMockSocket(validToken);
        socket.data.tokenExp = invalidExp as any;
        socket.data.userId = USER_ID;

        const timer = setupSocketExpiration(socket);

        expect(timer).toBeNull();
        expect(disconnectMock).toHaveBeenCalledTimes(1);
        expect(disconnectMock).toHaveBeenCalledWith(true);
      }
    });

    it("immediately disconnects socket and schedules no timer when finite tokenExp overflows to Infinity when multiplied by 1000", () => {
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");
      const { socket, disconnectMock } = createMockSocket(validToken);

      // Number.MAX_VALUE is a finite positive number, but Number.MAX_VALUE * 1000 overflows to Infinity
      expect(Number.isFinite(Number.MAX_VALUE)).toBe(true);
      expect(Number.isFinite(Number.MAX_VALUE * 1000)).toBe(false);

      socket.data.tokenExp = Number.MAX_VALUE;
      socket.data.userId = USER_ID;

      const timer = setupSocketExpiration(socket);

      expect(timer).toBeNull();
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    });

    it("cleans up timer on early socket disconnect and prevents callback execution", () => {
      const clearTimeoutSpy = vi.spyOn(global, "clearTimeout");
      const { socket, disconnectMock, listeners } = createMockSocket(validToken);
      const now = Date.now();
      socket.data.tokenExp = Math.floor((now + 60_000) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);

      // Socket disconnects early
      expect(listeners["disconnect"]).toBeDefined();
      listeners["disconnect"].forEach((fn) => fn("client namespace disconnect"));

      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

      // Advance timers past expiration: timer callback should NOT trigger disconnect
      vi.advanceTimersByTime(70_000);
      expect(disconnectMock).not.toHaveBeenCalled();
    });

    it("does not schedule further timers after socket has disconnected", () => {
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");
      const { socket, disconnectMock, listeners } = createMockSocket(validToken);
      const now = Date.now();
      // Long-lived token spanning multiple intervals
      socket.data.tokenExp = Math.floor((now + MAX_TIMER_DELAY_MS + 100_000) / 1000);
      socket.data.userId = USER_ID;

      setupSocketExpiration(socket);
      const initialTimerCalls = setTimeoutSpy.mock.calls.length;

      // Socket disconnects early
      listeners["disconnect"].forEach((fn) => fn("transport close"));

      // Advance time past the initial interval
      vi.advanceTimersByTime(MAX_TIMER_DELAY_MS + 200_000);

      // No new setTimeout calls should have occurred
      expect(setTimeoutSpy.mock.calls.length).toBe(initialTimerCalls);
      expect(disconnectMock).not.toHaveBeenCalled();
    });

    it("does not schedule a timer if socket is already disconnected (connected: false)", () => {
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      socket.data.tokenExp = Math.floor((now + 60_000) / 1000);
      socket.data.userId = USER_ID;
      (socket as any).connected = false;

      const timer = setupSocketExpiration(socket);

      expect(timer).toBeNull();
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    });

    it("cancels existing timer and maintains only one active timer if setupSocketExpiration is called again", () => {
      const clearTimeoutSpy = vi.spyOn(global, "clearTimeout");
      const { socket, disconnectMock } = createMockSocket(validToken);
      const now = Date.now();
      socket.data.tokenExp = Math.floor((now + 60_000) / 1000); // 1 minute
      socket.data.userId = USER_ID;

      // First call
      setupSocketExpiration(socket);

      // Second call with different expiration (2 minutes)
      socket.data.tokenExp = Math.floor((now + 120_000) / 1000);
      setupSocketExpiration(socket);

      // The first timer should have been cleared
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

      // Advance 70 seconds: first expiration time would have fired, but it was replaced
      vi.advanceTimersByTime(70_000);
      expect(disconnectMock).not.toHaveBeenCalled();

      // Advance to 120 seconds: second expiration fires
      vi.advanceTimersByTime(50_000);
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(disconnectMock).toHaveBeenCalledWith(true);
    });

    it("calls unref() on scheduled timers where supported", () => {
      const { socket } = createMockSocket(validToken);
      const now = Date.now();
      socket.data.tokenExp = Math.floor((now + 60_000) / 1000);
      socket.data.userId = USER_ID;

      // Intercept setTimeout to spy on the timer's unref method when created
      let unrefSpy: ReturnType<typeof vi.fn> | undefined;
      const originalSetTimeout = global.setTimeout;
      vi.spyOn(global, "setTimeout").mockImplementation((...args: any[]) => {
        const timer = (originalSetTimeout as any)(...args);
        if (typeof timer?.unref === "function") {
          unrefSpy = vi.spyOn(timer, "unref");
        }
        return timer;
      });

      const timer = setupSocketExpiration(socket);
      expect(timer).not.toBeNull();

      // Verify that unref() was actually called by the implementation
      expect(unrefSpy).toBeDefined();
      expect(unrefSpy).toHaveBeenCalledTimes(1);

      // Verify timer is unreferenced via hasRef() if supported by the timer implementation
      if (timer && typeof timer.hasRef === "function") {
        expect(timer.hasRef()).toBe(false);
      }
    });
  });
});

