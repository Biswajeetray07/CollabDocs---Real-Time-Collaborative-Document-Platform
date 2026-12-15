import { describe, it, expect, vi, afterEach } from "vitest";
import crypto from "node:crypto";
import { env } from "../config/env.js";
import { generateOTP, hashOTP, otpMatches, type OtpPurpose } from "./otp.js";

// SEC-10: OTPs are stored as HMAC-SHA-256 over "<purpose>:<otp>" keyed with OTP_HMAC_SECRET.

const OTP = "123456";
const PURPOSES: OtpPurpose[] = ["email-verification", "password-reset"];

/** Independent reference implementation of the expected stored hash. */
function referenceHmac(otp: string, purpose: OtpPurpose, secret = env.OTP_HMAC_SECRET): string {
  return crypto.createHmac("sha256", secret).update(`${purpose}:${otp}`).digest("hex");
}

/** The pre-SEC-10 storage format: unkeyed SHA-256 of the code. */
function legacySha256(otp: string): string {
  return crypto.createHash("sha256").update(otp).digest("hex");
}

describe("generateOTP (unchanged)", () => {
  it("produces a 6-digit code in [100000, 999999]", () => {
    for (let i = 0; i < 50; i++) {
      const otp = generateOTP();
      expect(otp).toMatch(/^\d{6}$/);
      expect(Number(otp)).toBeGreaterThanOrEqual(100000);
      expect(Number(otp)).toBeLessThanOrEqual(999999);
    }
  });
});

describe("hashOTP (SEC-10)", () => {
  it.each(PURPOSES)("returns 64 lowercase hex characters (%s)", (purpose) => {
    expect(hashOTP(OTP, purpose)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each(PURPOSES)("matches an independently computed HMAC-SHA-256 (%s)", (purpose) => {
    expect(hashOTP(OTP, purpose)).toBe(referenceHmac(OTP, purpose));
  });

  it.each(PURPOSES)("is not the legacy plain SHA-256 digest (%s)", (purpose) => {
    expect(hashOTP(OTP, purpose)).not.toBe(legacySha256(OTP));
  });

  it("binds the purpose: the same code hashes differently for the two flows", () => {
    expect(hashOTP(OTP, "email-verification")).not.toBe(hashOTP(OTP, "password-reset"));
  });

  it("is deterministic for the same code and purpose, and differs between codes", () => {
    expect(hashOTP(OTP, "password-reset")).toBe(hashOTP(OTP, "password-reset"));
    expect(hashOTP(OTP, "password-reset")).not.toBe(hashOTP("654321", "password-reset"));
  });

  it("never produces the legacy format for any code", () => {
    for (const otp of ["000000", "100000", "123456", "999999", generateOTP()]) {
      for (const purpose of PURPOSES) {
        expect(hashOTP(otp, purpose)).not.toBe(legacySha256(otp));
      }
    }
  });

  describe("depends on OTP_HMAC_SECRET", () => {
    afterEach(() => {
      vi.doUnmock("../config/env.js");
      vi.resetModules();
    });

    it("a different secret gives a different digest (and the configured one is used)", async () => {
      const otherSecret = "z".repeat(48);
      vi.resetModules();
      vi.doMock("../config/env.js", async (importOriginal) => {
        const actual = await importOriginal<typeof import("../config/env.js")>();
        return { ...actual, env: { ...actual.env, OTP_HMAC_SECRET: otherSecret } };
      });
      const fresh = await import("./otp.js");

      const withOther = fresh.hashOTP(OTP, "password-reset");

      expect(withOther).toBe(referenceHmac(OTP, "password-reset", otherSecret));
      expect(withOther).not.toBe(hashOTP(OTP, "password-reset"));
    });
  });
});

describe("otpMatches (SEC-10)", () => {
  it.each(PURPOSES)("accepts the correct code against its HMAC hash (%s)", (purpose) => {
    expect(otpMatches(OTP, hashOTP(OTP, purpose), purpose)).toBe(true);
  });

  it.each(PURPOSES)("rejects an incorrect code (%s)", (purpose) => {
    expect(otpMatches("654321", hashOTP(OTP, purpose), purpose)).toBe(false);
  });

  it("rejects a code hashed for the other purpose", () => {
    expect(otpMatches(OTP, hashOTP(OTP, "email-verification"), "password-reset")).toBe(false);
    expect(otpMatches(OTP, hashOTP(OTP, "password-reset"), "email-verification")).toBe(false);
  });

  it.each([
    ["empty", ""],
    ["too short", "ab".repeat(31)],
    ["too long", "ab".repeat(33)],
    ["non-hex", "z".repeat(64)],
    ["uppercase hex", hashOTP(OTP, "password-reset").toUpperCase()],
    ["plain text", "data07-active"],
  ])("returns false (without throwing) for a %s stored hash", (_label, stored) => {
    expect(() => otpMatches(OTP, stored, "password-reset")).not.toThrow();
    expect(otpMatches(OTP, stored, "password-reset")).toBe(false);
  });

  it("returns false (without throwing) for a non-string stored value", () => {
    expect(otpMatches(OTP, null as unknown as string, "email-verification")).toBe(false);
    expect(otpMatches(OTP, undefined as unknown as string, "email-verification")).toBe(false);
  });

  describe("legacy plain SHA-256 records are no longer accepted", () => {
    it.each(PURPOSES)("rejects a legacy SHA-256 record even for the correct code (%s)", (purpose) => {
      expect(otpMatches(OTP, legacySha256(OTP), purpose)).toBe(false);
    });

    it("rejects a legacy SHA-256 record for an incorrect code", () => {
      expect(otpMatches("654321", legacySha256(OTP), "password-reset")).toBe(false);
    });
  });
});
