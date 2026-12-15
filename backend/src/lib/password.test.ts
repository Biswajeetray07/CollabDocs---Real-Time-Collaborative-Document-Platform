import { describe, it, expect, vi, afterEach } from "vitest";
import bcrypt from "bcryptjs";
import {
  hashPassword,
  comparePassword,
  comparePasswordForMissingUser,
  getDummyPasswordHash,
  PasswordHashInputError,
  BCRYPT_MAX_PASSWORD_BYTES,
} from "./password.js";
import { AppError } from "../errors/app.error.js";

// SEC-05: real bcryptjs (no mocks). bcrypt uses only the first 72 UTF-8 bytes of a password.

const PREFIX_72 = "p".repeat(71) + "x"; // 72 ASCII bytes
const EMOJI = "\u{1F600}"; // 4 UTF-8 bytes

/** Creates a hash the way the app did before SEC-05: no length check. */
function legacyHash(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

describe("password helpers (SEC-05)", () => {
  it("fixtures have the intended UTF-8 byte lengths", () => {
    expect(Buffer.byteLength(PREFIX_72, "utf8")).toBe(BCRYPT_MAX_PASSWORD_BYTES);
    expect(Buffer.byteLength(PREFIX_72 + "A", "utf8")).toBe(73);
    expect(Buffer.byteLength(EMOJI.repeat(19), "utf8")).toBe(76);
  });

  it("hashes and verifies a password of exactly 72 ASCII bytes", async () => {
    const hash = await hashPassword(PREFIX_72);

    expect(hash).toMatch(/^\$2b\$10\$/);
    await expect(comparePassword(PREFIX_72, hash)).resolves.toBe(true);
  });

  it("fails verification when a byte within the first 72 bytes changes", async () => {
    const hash = await hashPassword(PREFIX_72);

    // Last (72nd) byte changed
    await expect(comparePassword("p".repeat(71) + "y", hash)).resolves.toBe(false);
    // First byte changed
    await expect(comparePassword("q" + PREFIX_72.slice(1), hash)).resolves.toBe(false);
  });

  it("documents bcrypt's truncation: a legacy hash of prefix+A also accepts prefix+B", async () => {
    const hash = await legacyHash(PREFIX_72 + "A");

    expect(bcrypt.truncates(PREFIX_72 + "A")).toBe(true);
    await expect(bcrypt.compare(PREFIX_72 + "B", hash)).resolves.toBe(true);
    await expect(bcrypt.compare(PREFIX_72, hash)).resolves.toBe(true);
  });

  it("hashPassword rejects a 73-byte password instead of creating a truncated hash", async () => {
    const error = await hashPassword(PREFIX_72 + "A").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PasswordHashInputError);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ statusCode: 500, message: "Failed to process password" });
  });

  it("hashPassword rejects a multibyte password over 72 bytes (19 emoji = 76 bytes)", async () => {
    await expect(hashPassword(EMOJI.repeat(19))).rejects.toBeInstanceOf(PasswordHashInputError);
  });

  it("hashPassword accepts a multibyte password of exactly 72 bytes (18 emoji)", async () => {
    const password = EMOJI.repeat(18);
    const hash = await hashPassword(password);

    await expect(comparePassword(password, hash)).resolves.toBe(true);
  });

  it("comparePassword still accepts a long password against a legacy hash (login compatibility)", async () => {
    const legacyPassword = PREFIX_72 + "-legacy-long-suffix"; // 91 bytes
    const hash = await legacyHash(legacyPassword);

    await expect(comparePassword(legacyPassword, hash)).resolves.toBe(true);
  });

  it("comparePassword still rejects a wrong password against a legacy hash", async () => {
    const hash = await legacyHash(PREFIX_72 + "-legacy-long-suffix");

    await expect(comparePassword("p".repeat(70) + "zz-legacy-long-suffix", hash)).resolves.toBe(
      false,
    );
  });
});

// SEC-06: logins for a nonexistent email do the same bcrypt work against a dummy hash.
describe("comparePasswordForMissingUser (SEC-06)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it.each([
    ["an ordinary password", "correct-horse-battery"],
    ["an empty password", ""],
    ["a password over 72 UTF-8 bytes", "x".repeat(150)],
    ["a multibyte password over 72 bytes", "\u{1F600}".repeat(30)],
  ])("always resolves false for %s", async (_label, password) => {
    await expect(comparePasswordForMissingUser(password)).resolves.toBe(false);
  });

  it("the dummy hash is a valid 60-character $2b$ bcrypt hash", async () => {
    const dummyHash = await getDummyPasswordHash();

    expect(dummyHash).toHaveLength(60);
    expect(dummyHash).toMatch(/^\$2b\$\d{2}\$[./A-Za-z0-9]{53}$/);
  });

  it("the dummy hash uses the same cost factor as real password hashes (SALT_ROUNDS)", async () => {
    const dummyHash = await getDummyPasswordHash();
    const realHash = await hashPassword("a-real-password");

    expect(bcrypt.getRounds(dummyHash)).toBe(10);
    expect(bcrypt.getRounds(dummyHash)).toBe(bcrypt.getRounds(realHash));
  });

  it("performs a real bcrypt comparison against the dummy hash", async () => {
    const dummyHash = await getDummyPasswordHash();
    const compareSpy = vi.spyOn(bcrypt, "compare");

    await comparePasswordForMissingUser("some-password");

    expect(compareSpy).toHaveBeenCalledTimes(1);
    expect(compareSpy).toHaveBeenCalledWith("some-password", dummyHash);
  });

  it("generates the dummy hash only once across multiple calls", async () => {
    // Fresh module instance, so the memo starts empty for this test
    vi.resetModules();
    const freshBcrypt = (await import("bcryptjs")).default;
    const hashSpy = vi.spyOn(freshBcrypt, "hash");
    const fresh = await import("./password.js");

    const first = fresh.getDummyPasswordHash();
    const second = fresh.getDummyPasswordHash();
    await Promise.all([
      fresh.comparePasswordForMissingUser("one"),
      fresh.comparePasswordForMissingUser("two"),
      fresh.comparePasswordForMissingUser("three"),
    ]);

    expect(second).toBe(first);
    expect(await fresh.getDummyPasswordHash()).toBe(await first);
    expect(hashSpy).toHaveBeenCalledTimes(1);
  });
});
