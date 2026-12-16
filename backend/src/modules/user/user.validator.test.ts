import { describe, it, expect } from "vitest";
import { updateProfileSchema } from "./user.validator.js";

describe("updateProfileSchema", () => {
  it("accepts a valid name and trims it", () => {
    expect(updateProfileSchema.parse({ name: "  Ada Lovelace  " })).toEqual({ name: "Ada Lovelace" });
  });

  it.each([
    ["2 characters", "Al"],
    ["50 characters", "a".repeat(50)],
  ])("accepts a name of exactly %s", (_label, name) => {
    expect(updateProfileSchema.parse({ name })).toEqual({ name });
  });

  it.each([
    ["too short", "A", "Name must be at least 2 characters long"],
    ["only spaces", "     ", "Name must be at least 2 characters long"],
    ["too long", "a".repeat(51), "Name cannot exceed 50 characters"],
  ])("rejects a name that is %s", (_label, name, message) => {
    const result = updateProfileSchema.safeParse({ name });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["name"], message }),
    ]);
  });

  it.each([
    ["missing", {}],
    ["null", { name: null }],
    ["a number", { name: 42 }],
  ])("rejects a name that is %s", (_label, body) => {
    const result = updateProfileSchema.safeParse(body);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["name"]]);
  });

  it.each([
    ["email", { name: "Ada", email: "other@example.com" }],
    ["isEmailVerified", { name: "Ada", isEmailVerified: true }],
  ])("rejects an unknown field (%s)", (_label, body) => {
    const result = updateProfileSchema.safeParse(body);

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ code: "unrecognized_keys" }),
    ]);
  });
});
