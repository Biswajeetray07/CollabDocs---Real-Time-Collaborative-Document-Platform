import { describe, it, expect } from "vitest";
import {
  getCommentsQuerySchema,
  createCommentSchema,
  updateCommentSchema,
  MAX_COMMENT_CONTENT_LENGTH,
} from "./comment.validator.js";
import { encodeCommentCursor } from "./comment.pagination.js";
import { BadRequestError } from "../../errors/app.error.js";

// API-03C: GET /api/comments query validation. Query values arrive as strings.

const BASE = { targetType: "DOCUMENT", targetId: "doc-1" };
const VALID_CURSOR = encodeCommentCursor({
  createdAt: new Date("2026-06-15T12:34:56.789Z"),
  id: "5f0c2a8e-3b1d-4c6e-9a7f-1234567890ab",
});

describe("getCommentsQuerySchema (API-03C)", () => {
  it("defaults limit to 20 and leaves cursor undefined", () => {
    const parsed = getCommentsQuerySchema.parse(BASE);

    expect(parsed).toEqual({ targetType: "DOCUMENT", targetId: "doc-1", limit: 20 });
    expect(parsed.cursor).toBeUndefined();
  });

  it.each([
    ["1", 1],
    ["20", 20],
    ["50", 50],
  ])("accepts limit=%s", (limit, expected) => {
    expect(getCommentsQuerySchema.parse({ ...BASE, limit }).limit).toBe(expected);
  });

  it.each([
    ["0", "Limit must be at least 1"],
    ["-1", "Limit must be at least 1"],
    ["51", "Limit cannot exceed 50"],
    ["1.5", "Limit must be an integer"],
  ])("rejects limit=%s", (limit, message) => {
    const result = getCommentsQuerySchema.safeParse({ ...BASE, limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["limit"], message }),
    ]);
  });

  it.each([
    ["a malformed limit", "abc"],
    ["a repeated limit (array)", ["10", "20"]],
  ])("rejects %s", (_label, limit) => {
    const result = getCommentsQuerySchema.safeParse({ ...BASE, limit });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["limit"]]);
  });

  it("passes a valid cursor through unchanged (the service decodes it)", () => {
    const parsed = getCommentsQuerySchema.parse({ ...BASE, cursor: VALID_CURSOR });

    expect(parsed.cursor).toBe(VALID_CURSOR);
  });

  it.each([
    ["a malformed cursor", "not-a-cursor!"],
    ["an empty cursor", ""],
    ["a repeated cursor (array)", [VALID_CURSOR, VALID_CURSOR]],
  ])("rejects %s with BadRequestError Invalid pagination cursor", (_label, cursor) => {
    expect(() => getCommentsQuerySchema.parse({ ...BASE, cursor })).toThrow(BadRequestError);
    expect(() => getCommentsQuerySchema.parse({ ...BASE, cursor })).toThrow(
      "Invalid pagination cursor",
    );
  });

  it("still rejects unknown query parameters (strict)", () => {
    const result = getCommentsQuerySchema.safeParse({ ...BASE, page: "2" });

    expect(result.success).toBe(false);
  });

  it("still requires targetType and targetId", () => {
    expect(getCommentsQuerySchema.safeParse({ targetId: "doc-1" }).success).toBe(false);
    expect(getCommentsQuerySchema.safeParse({ targetType: "DOCUMENT" }).success).toBe(false);
    expect(getCommentsQuerySchema.safeParse({ ...BASE, targetType: "FOLDER" }).success).toBe(false);
  });
});

// API-04: identical content rules for creating and editing a comment.
describe.each([
  ["createCommentSchema", createCommentSchema, { targetType: "DOCUMENT", targetId: "doc-1" }],
  ["updateCommentSchema", updateCommentSchema, {}],
] as const)("%s content length (API-04)", (_name, schema, base) => {
  const TOO_LONG = "Content cannot exceed 5000 characters";

  function parse(content: unknown) {
    return schema.safeParse({ ...base, content });
  }

  function expectContentIssue(result: ReturnType<typeof parse>, message: string) {
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["content"], message }),
    ]);
  }

  it("uses a maximum of 5000", () => {
    expect(MAX_COMMENT_CONTENT_LENGTH).toBe(5000);
  });

  it("accepts exactly 5000 characters", () => {
    const content = "a".repeat(5000);
    const result = parse(content);

    expect(result.success).toBe(true);
    expect(result.data?.content).toBe(content);
  });

  it("rejects 5001 characters with the exact message (no truncation)", () => {
    expectContentIssue(parse("a".repeat(5001)), TOO_LONG);
  });

  it("accepts 5000 characters surrounded by whitespace, storing the trimmed value", () => {
    const core = "a".repeat(5000);
    const result = parse(`  \n\t${core}\t\n  `);

    expect(result.success).toBe(true);
    expect(result.data?.content).toBe(core);
    expect(result.data?.content).toHaveLength(5000);
  });

  // Zod 4 measures string length in Unicode code points: an emoji is 2 UTF-16 units but 1 code point.
  it("counts code points: 2500 emoji (5000 UTF-16 units) are accepted", () => {
    const content = "😀".repeat(2500);

    expect(content).toHaveLength(5000);
    expect(parse(content).success).toBe(true);
  });

  it("counts code points: 2501 emoji (5002 UTF-16 units, 2501 code points) are accepted", () => {
    const content = "😀".repeat(2501);

    expect(content).toHaveLength(5002);
    expect(parse(content).success).toBe(true);
  });

  it("counts code points: 5000 emoji (5000 code points) are accepted", () => {
    expect(parse("😀".repeat(5000)).success).toBe(true);
  });

  it("counts code points: 5001 emoji (5001 code points) are rejected", () => {
    expectContentIssue(parse("😀".repeat(5001)), TOO_LONG);
  });

  it("still rejects missing content", () => {
    expectContentIssue(schema.safeParse({ ...base }), "Content is required");
  });

  it.each([
    ["empty", ""],
    ["whitespace-only", "   \n\t  "],
  ])("still rejects %s content", (_label, content) => {
    expectContentIssue(parse(content), "Content cannot be empty");
  });

  it.each([
    ["a number", 42],
    ["null", null],
    ["an array", ["a"]],
  ])("still rejects non-string content (%s)", (_label, content) => {
    expectContentIssue(parse(content), "Content is required");
  });
});
