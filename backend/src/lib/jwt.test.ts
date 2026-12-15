import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  getTokenExpiresAt,
} from "./jwt.js";

const USER_ID = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-11-06T12:00:00.000Z");
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function decode(token: string): JwtPayload {
  const payload = jwt.decode(token);
  if (!payload || typeof payload !== "object") throw new Error("Undecodable token");
  return payload;
}

beforeEach(() => {
  // Freeze the clock so every token below shares the same 1-second `iat`.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("signRefreshToken — uniqueness (AUTH-01)", () => {
  it("produces different tokens for the same user within the same second", () => {
    const a = signRefreshToken({ userId: USER_ID });
    const b = signRefreshToken({ userId: USER_ID });

    expect(decode(a).iat).toBe(decode(b).iat);
    expect(a).not.toBe(b);
    expect(hashToken(a)).not.toBe(hashToken(b));
  });

  it("gives each token a distinct, random UUID jti", () => {
    const tokens = Array.from({ length: 50 }, () => signRefreshToken({ userId: USER_ID }));
    const jtis = tokens.map((t) => decode(t).jti);

    for (const jti of jtis) {
      expect(jti).toMatch(UUID_V4);
    }
    expect(new Set(jtis).size).toBe(tokens.length);
  });

  it("verifies each token independently and preserves the userId claim", () => {
    const a = signRefreshToken({ userId: USER_ID });
    const b = signRefreshToken({ userId: USER_ID });

    expect(verifyRefreshToken(a)).toEqual({ userId: USER_ID });
    expect(verifyRefreshToken(b)).toEqual({ userId: USER_ID });
    expect(decode(a).userId).toBe(USER_ID);
    expect(decode(b).userId).toBe(USER_ID);
  });

  it("keeps the configured refresh expiry unchanged", () => {
    const token = signRefreshToken({ userId: USER_ID });
    const reference = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_REFRESH_SECRET, {
      expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions["expiresIn"],
    });

    expect(decode(token).exp).toBe(decode(reference).exp);
  });

  it("still verifies a refresh token issued before jti was introduced", () => {
    const legacy = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_REFRESH_SECRET, {
      expiresIn: "7d",
    });

    expect(decode(legacy).jti).toBeUndefined();
    expect(verifyRefreshToken(legacy)).toEqual({ userId: USER_ID });
  });

  it("produces a 64-character hex SHA-256 hash distinct from the raw token", () => {
    const token = signRefreshToken({ userId: USER_ID });
    const hash = hashToken(token);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    expect(hashToken(token)).toBe(hash);
  });

  it("is rejected when presented as an access token", () => {
    const refresh = signRefreshToken({ userId: USER_ID });

    expect(() => verifyAccessToken(refresh)).toThrow();
  });
});

describe("getTokenExpiresAt — refresh lifetime source of truth (AUTH-03)", () => {
  it("uses the default 7d refresh lifetime when JWT_REFRESH_EXPIRES_IN is unset", () => {
    // Guards the default; a non-default lifetime is covered in auth.refresh-lifetime.test.ts.
    expect(env.JWT_REFRESH_EXPIRES_IN).toBe("7d");

    const token = signRefreshToken({ userId: USER_ID });

    expect(getTokenExpiresAt(token)).toEqual(new Date(NOW.getTime() + 7 * 24 * 60 * 60 * 1000));
  });

  it("returns exactly the token's own exp claim", () => {
    const token = signRefreshToken({ userId: USER_ID });

    expect(getTokenExpiresAt(token).getTime()).toBe(decode(token).exp! * 1000);
  });

  it("throws for a token without an exp claim", () => {
    const noExp = jwt.sign({ userId: USER_ID }, env.JWT_REFRESH_SECRET);

    expect(() => getTokenExpiresAt(noExp)).toThrow("missing a valid exp");
    expect(() => getTokenExpiresAt("not-a-jwt")).toThrow("missing a valid exp");
  });
});

describe("signAccessToken — behavior unchanged", () => {
  it("carries userId and exp but no jti", () => {
    const token = signAccessToken({ userId: USER_ID });
    const payload = decode(token);

    expect(payload.userId).toBe(USER_ID);
    expect(payload.jti).toBeUndefined();
    expect(verifyAccessToken(token)).toEqual({ userId: USER_ID, exp: payload.exp, tv: 0 });
  });

  it("carries the token version as a `tv` claim and returns it from verification (SEC-04)", () => {
    const token = signAccessToken({ userId: USER_ID, tv: 3 });

    expect(decode(token).tv).toBe(3);
    expect(verifyAccessToken(token).tv).toBe(3);
  });

  it("treats an access token without `tv` (issued before SEC-04) as version 0", () => {
    const legacy = jwt.sign({ userId: USER_ID, typ: "access" }, env.JWT_ACCESS_SECRET, {
      expiresIn: "15m",
    });

    expect(decode(legacy).tv).toBeUndefined();
    expect(verifyAccessToken(legacy).tv).toBe(0);
  });

  it.each([-1, 1.5, "2", null])("rejects a malformed tv claim (%s)", (tv) => {
    const bad = jwt.sign({ userId: USER_ID, typ: "access", tv }, env.JWT_ACCESS_SECRET, {
      expiresIn: "15m",
    });

    expect(() => verifyAccessToken(bad)).toThrow("invalid tv");
  });

  it("does not add tv to refresh tokens", () => {
    expect(decode(signRefreshToken({ userId: USER_ID })).tv).toBeUndefined();
  });

  it("keeps the configured access expiry", () => {
    const token = signAccessToken({ userId: USER_ID });
    const reference = jwt.sign({ userId: USER_ID, typ: "access" }, env.JWT_ACCESS_SECRET, {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions["expiresIn"],
    });

    expect(decode(token).exp).toBe(decode(reference).exp);
  });

  it("is rejected when presented as a refresh token", () => {
    const access = signAccessToken({ userId: USER_ID });

    expect(() => verifyRefreshToken(access)).toThrow();
  });
});

describe("token purpose and algorithm (SEC-09)", () => {
  describe("signing", () => {
    it("access tokens carry typ: access with their existing claims", () => {
      const payload = decode(signAccessToken({ userId: USER_ID, tv: 2 }));

      expect(payload.typ).toBe("access");
      expect(payload.userId).toBe(USER_ID);
      expect(payload.tv).toBe(2);
      expect(payload.iat).toBe(Math.floor(NOW.getTime() / 1000));
      expect(typeof payload.exp).toBe("number");
      expect(payload.jti).toBeUndefined();
    });

    it("refresh tokens carry typ: refresh with their existing claims", () => {
      const payload = decode(signRefreshToken({ userId: USER_ID }));

      expect(payload.typ).toBe("refresh");
      expect(payload.userId).toBe(USER_ID);
      expect(payload.jti).toMatch(UUID_V4);
      expect(payload.iat).toBe(Math.floor(NOW.getTime() / 1000));
      expect(typeof payload.exp).toBe("number");
      expect(payload.tv).toBeUndefined();
    });

    it("both tokens are signed with HS256", () => {
      const accessHeader = jwt.decode(signAccessToken({ userId: USER_ID }), { complete: true })?.header;
      const refreshHeader = jwt.decode(signRefreshToken({ userId: USER_ID }), { complete: true })?.header;

      expect(accessHeader?.alg).toBe("HS256");
      expect(refreshHeader?.alg).toBe("HS256");
    });
  });

  describe("purpose rejection (simulates identical secrets)", () => {
    it("verifyAccessToken rejects typ: refresh even when signed with the access secret", () => {
      const disguised = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_ACCESS_SECRET, {
        expiresIn: "7d",
      });

      expect(() => verifyAccessToken(disguised)).toThrow("wrong token type");
    });

    it("verifyRefreshToken rejects typ: access even when signed with the refresh secret", () => {
      const disguised = jwt.sign({ userId: USER_ID, typ: "access" }, env.JWT_REFRESH_SECRET, {
        expiresIn: "15m",
      });

      expect(() => verifyRefreshToken(disguised)).toThrow("wrong token type");
    });

    it.each(["", "ACCESS", "reset", 1, null])(
      "verifyAccessToken rejects any other typ value (%j)",
      (typ) => {
        const token = jwt.sign({ userId: USER_ID, typ }, env.JWT_ACCESS_SECRET, { expiresIn: "15m" });

        expect(() => verifyAccessToken(token)).toThrow("wrong token type");
      },
    );

    it("the purpose error never mentions expiry (socket auth maps it to 'Invalid access token')", () => {
      const disguised = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_ACCESS_SECRET, {
        expiresIn: "7d",
      });

      let message = "";
      try {
        verifyAccessToken(disguised);
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message).toContain("wrong token type");
      expect(message.toLowerCase()).not.toContain("expired");
    });
  });

  describe("typ is required", () => {
    it("rejects an access token without typ, even when correctly signed and unexpired", () => {
      const untyped = jwt.sign({ userId: USER_ID }, env.JWT_ACCESS_SECRET, { expiresIn: "15m" });

      expect(decode(untyped).typ).toBeUndefined();
      expect(() => verifyAccessToken(untyped)).toThrow("wrong token type");
    });

    it("rejects a refresh token without typ, even when correctly signed and unexpired", () => {
      const untyped = jwt.sign({ userId: USER_ID }, env.JWT_REFRESH_SECRET, {
        expiresIn: "7d",
        jwtid: "00000000-0000-4000-8000-0000000000aa",
      });

      expect(decode(untyped).typ).toBeUndefined();
      expect(() => verifyRefreshToken(untyped)).toThrow("wrong token type");
    });
  });

  describe("algorithm pinning", () => {
    it("rejects an HS512 access token signed with the correct secret", () => {
      const hs512 = jwt.sign({ userId: USER_ID, typ: "access" }, env.JWT_ACCESS_SECRET, {
        algorithm: "HS512",
        expiresIn: "15m",
      });

      expect(() => verifyAccessToken(hs512)).toThrow("invalid algorithm");
    });

    it("rejects an HS512 refresh token signed with the correct secret", () => {
      const hs512 = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_REFRESH_SECRET, {
        algorithm: "HS512",
        expiresIn: "7d",
      });

      expect(() => verifyRefreshToken(hs512)).toThrow("invalid algorithm");
    });

    it("keeps accepting HS256 tokens issued by the app", () => {
      expect(verifyAccessToken(signAccessToken({ userId: USER_ID, tv: 1 })).tv).toBe(1);
      expect(verifyRefreshToken(signRefreshToken({ userId: USER_ID }))).toEqual({ userId: USER_ID });
    });
  });
});
