import { describe, it, expect } from "vitest";
import {
  listVersionsQuerySchema,
  DEFAULT_LIST_VERSIONS_LIMIT,
} from "./document-version.validator.js";

// API-03A: version listing is bounded by default. Query values arrive as strings.
describe("listVersionsQuerySchema (API-03A)", () => {
  it("defaults an omitted query to { limit: 20, offset: 0 }", () => {
    expect(DEFAULT_LIST_VERSIONS_LIMIT).toBe(20);
    expect(listVersionsQuerySchema.parse({})).toEqual({ limit: 20, offset: 0 });
  });

  it("defaults only the missing value when one is supplied", () => {
    expect(listVersionsQuerySchema.parse({ limit: "5" })).toEqual({ limit: 5, offset: 0 });
    expect(listVersionsQuerySchema.parse({ offset: "40" })).toEqual({ limit: 20, offset: 40 });
  });

  it.each([
    [{ limit: "1", offset: "0" }, { limit: 1, offset: 0 }],
    [{ limit: "50", offset: "10" }, { limit: 50, offset: 10 }],
    [{ limit: "100", offset: "500" }, { limit: 100, offset: 500 }],
  ])("preserves explicit values %j", (query, expected) => {
    expect(listVersionsQuerySchema.parse(query)).toEqual(expected);
  });

  it.each([
    ["limit = 0", { limit: "0" }, "limit", "Limit must be at least 1"],
    ["a negative limit", { limit: "-1" }, "limit", "Limit must be at least 1"],
    ["limit above 100", { limit: "101" }, "limit", "Limit cannot exceed 100"],
    ["a non-integer limit", { limit: "1.5" }, "limit", "Limit must be an integer"],
    ["a negative offset", { offset: "-1" }, "offset", "Offset cannot be negative"],
    ["a non-integer offset", { offset: "2.5" }, "offset", "Offset must be an integer"],
  ])("rejects %s", (_label, query, field, message) => {
    const result = listVersionsQuerySchema.safeParse(query);

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: [field], message }),
    ]);
  });

  it.each([
    ["a malformed limit", { limit: "abc" }, "limit"],
    ["a malformed offset", { offset: "abc" }, "offset"],
    ["a repeated limit (array)", { limit: ["10", "20"] }, "limit"],
  ])("rejects %s", (_label, query, field) => {
    const result = listVersionsQuerySchema.safeParse(query);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[field]]);
  });
});
