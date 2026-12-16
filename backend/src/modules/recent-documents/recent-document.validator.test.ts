import { describe, it, expect } from "vitest";
import { listRecentDocumentsQuerySchema } from "./recent-document.validator.js";

describe("listRecentDocumentsQuerySchema", () => {
  it("defaults limit to 20", () => {
    expect(listRecentDocumentsQuerySchema.parse({})).toEqual({ limit: 20 });
  });

  it.each([
    ["1", 1],
    ["20", 20],
    ["50", 50],
  ])("accepts limit=%s", (limit, expected) => {
    expect(listRecentDocumentsQuerySchema.parse({ limit }).limit).toBe(expected);
  });

  it("ignores unrelated query parameters", () => {
    expect(listRecentDocumentsQuerySchema.parse({ limit: "5", _: "123" })).toEqual({ limit: 5 });
  });

  it.each([
    ["0", "Limit must be at least 1"],
    ["-3", "Limit must be at least 1"],
    ["51", "Limit cannot exceed 50"],
    ["2.5", "Limit must be an integer"],
  ])("rejects limit=%s", (limit, message) => {
    const result = listRecentDocumentsQuerySchema.safeParse({ limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["limit"], message }),
    ]);
  });

  it.each([
    ["a non-numeric limit", "abc"],
    ["a repeated limit (array)", ["10", "20"]],
  ])("rejects %s", (_label, limit) => {
    const result = listRecentDocumentsQuerySchema.safeParse({ limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["limit"]]);
  });
});
