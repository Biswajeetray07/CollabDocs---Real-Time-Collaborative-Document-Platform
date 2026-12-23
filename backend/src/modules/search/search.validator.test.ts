import { describe, it, expect } from "vitest";
import { searchQuerySchema } from "./search.validator.js";

describe("searchQuerySchema", () => {
  it("trims the query, defaults limit to 20 and searches names and text by default", () => {
    expect(searchQuerySchema.parse({ q: "  roadmap  " })).toEqual({
      q: "roadmap",
      limit: 20,
      in: "all",
    });
  });

  it("accepts in=name (names only)", () => {
    expect(searchQuerySchema.parse({ q: "plan", in: "name" }).in).toBe("name");
  });

  it("rejects an unknown in value", () => {
    const result = searchQuerySchema.safeParse({ q: "plan", in: "content" });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["in"], message: 'in must be "all" or "name"' }),
    ]);
  });

  it.each([
    ["2 characters", "ab"],
    ["100 characters", "a".repeat(100)],
  ])("accepts a query of exactly %s", (_label, q) => {
    expect(searchQuerySchema.parse({ q }).q).toBe(q);
  });

  it("keeps wildcard characters as typed (the repository escapes them)", () => {
    expect(searchQuerySchema.parse({ q: "50%_off\\" }).q).toBe("50%_off\\");
  });

  it("ignores unrelated query parameters", () => {
    expect(searchQuerySchema.parse({ q: "plan", limit: "5", _: "1" })).toEqual({
      q: "plan",
      limit: 5,
      in: "all",
    });
  });

  it.each([
    ["too short", "a", "Search query must be at least 2 characters long"],
    ["only spaces", "     ", "Search query must be at least 2 characters long"],
    ["too long", "a".repeat(101), "Search query cannot exceed 100 characters"],
  ])("rejects a query that is %s", (_label, q, message) => {
    const result = searchQuerySchema.safeParse({ q });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ["q"], message })]);
  });

  it.each([
    ["missing", {}],
    ["repeated (array)", { q: ["ab", "cd"] }],
  ])("rejects a query that is %s", (_label, query) => {
    const result = searchQuerySchema.safeParse(query);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["q"]]);
  });

  it.each([
    ["0", "Limit must be at least 1"],
    ["51", "Limit cannot exceed 50"],
    ["2.5", "Limit must be an integer"],
  ])("rejects limit=%s", (limit, message) => {
    const result = searchQuerySchema.safeParse({ q: "plan", limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ["limit"], message })]);
  });
});
