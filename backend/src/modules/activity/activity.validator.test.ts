import { describe, it, expect } from "vitest";
import { listActivityQuerySchema } from "./activity.validator.js";
import { encodeTimestampIdCursor } from "../../lib/pagination-cursor.js";
import { BadRequestError } from "../../errors/app.error.js";

const VALID_CURSOR = encodeTimestampIdCursor({
  createdAt: new Date("2026-12-17T09:00:00.000Z"),
  id: "00000000-0000-4000-8000-000000000099",
});

describe("listActivityQuerySchema", () => {
  it("defaults limit to 20 with no cursor", () => {
    expect(listActivityQuerySchema.parse({})).toEqual({ limit: 20, cursor: undefined });
  });

  it("accepts a limit and a valid cursor, ignoring unrelated parameters", () => {
    expect(listActivityQuerySchema.parse({ limit: "5", cursor: VALID_CURSOR, _: "1" })).toEqual({
      limit: 5,
      cursor: VALID_CURSOR,
    });
  });

  it.each([
    ["0", "Limit must be at least 1"],
    ["51", "Limit cannot exceed 50"],
    ["2.5", "Limit must be an integer"],
  ])("rejects limit=%s", (limit, message) => {
    const result = listActivityQuerySchema.safeParse({ limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ["limit"], message })]);
  });

  it.each([
    ["a malformed cursor", "not-a-cursor!"],
    ["an empty cursor", ""],
    ["a repeated cursor (array)", [VALID_CURSOR, VALID_CURSOR]],
  ])("rejects %s with BadRequestError Invalid pagination cursor", (_label, cursor) => {
    expect(() => listActivityQuerySchema.parse({ cursor })).toThrow(BadRequestError);
    expect(() => listActivityQuerySchema.parse({ cursor })).toThrow("Invalid pagination cursor");
  });
});
