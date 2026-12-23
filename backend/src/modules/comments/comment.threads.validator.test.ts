import { describe, it, expect } from "vitest";
import {
  createCommentSchema,
  getOpenThreadsQuerySchema,
  getResolvedThreadsQuerySchema,
  resolveCommentSchema,
  MAX_ANCHOR_POSITION_LENGTH,
  MAX_COMMENT_QUOTE_LENGTH,
} from "./comment.validator.js";

// Line and selection comments, replies and resolving: request validation.

const BASE = { content: "Looks good", targetType: "DOCUMENT", targetId: "doc-1" };
const ANCHOR = { start: "AQIDBAUGBwg=", end: "CQoLDA0ODxA=" };

function issues(input: unknown) {
  const result = createCommentSchema.safeParse(input);
  expect(result.success).toBe(false);
  return result.error!.issues.map((issue) => ({ path: issue.path, message: issue.message }));
}

describe("createCommentSchema: the three kinds of comment", () => {
  it("accepts a general comment (content only), unchanged", () => {
    expect(createCommentSchema.parse(BASE)).toEqual(BASE);
  });

  it("accepts a line or selection comment (anchor + quote), trimming the quote", () => {
    const parsed = createCommentSchema.parse({ ...BASE, anchor: ANCHOR, quote: "  the line  " });

    expect(parsed.anchor).toEqual(ANCHOR);
    expect(parsed.quote).toBe("the line");
    expect(parsed.parentId).toBeUndefined();
  });

  it("accepts a reply (parentId)", () => {
    const parsed = createCommentSchema.parse({ ...BASE, parentId: " c-1 " });

    expect(parsed.parentId).toBe("c-1");
    expect(parsed.anchor).toBeUndefined();
  });

  it("refuses a reply with its own anchor or quote", () => {
    expect(issues({ ...BASE, parentId: "c-1", anchor: ANCHOR, quote: "x" })).toEqual([
      { path: ["parentId"], message: "A reply cannot have its own anchor or quote" },
    ]);
    expect(issues({ ...BASE, parentId: "c-1", quote: "x" })).toEqual([
      { path: ["parentId"], message: "A reply cannot have its own anchor or quote" },
    ]);
  });

  it("needs the quote with an anchor, and the anchor with a quote", () => {
    expect(issues({ ...BASE, anchor: ANCHOR })).toEqual([
      { path: ["quote"], message: "Quote is required with an anchor" },
    ]);
    expect(issues({ ...BASE, quote: "the line" })).toEqual([
      { path: ["anchor"], message: "Anchor is required with a quote" },
    ]);
  });
});

describe("createCommentSchema: anchor and quote limits", () => {
  it(`accepts anchor positions up to ${MAX_ANCHOR_POSITION_LENGTH} characters`, () => {
    const long = "A".repeat(MAX_ANCHOR_POSITION_LENGTH);
    const result = createCommentSchema.safeParse({
      ...BASE,
      anchor: { start: long, end: long },
      quote: "x",
    });

    expect(result.success).toBe(true);
  });

  it.each([
    ["too long", "A".repeat(MAX_ANCHOR_POSITION_LENGTH + 1)],
    ["not base64", "not base64!"],
    ["empty", ""],
  ])("refuses an anchor position that is %s", (_label, start) => {
    const found = issues({ ...BASE, anchor: { start, end: ANCHOR.end }, quote: "x" });

    expect(found).toContainEqual({ path: ["anchor", "start"], message: "Invalid comment anchor" });
  });

  it("refuses unknown anchor fields and a missing end", () => {
    expect(
      createCommentSchema.safeParse({ ...BASE, anchor: { ...ANCHOR, extra: "x" }, quote: "x" })
        .success,
    ).toBe(false);
    expect(
      createCommentSchema.safeParse({ ...BASE, anchor: { start: ANCHOR.start }, quote: "x" })
        .success,
    ).toBe(false);
  });

  it(`accepts a ${MAX_COMMENT_QUOTE_LENGTH}-character quote and refuses a longer one`, () => {
    const ok = createCommentSchema.safeParse({
      ...BASE,
      anchor: ANCHOR,
      quote: "q".repeat(MAX_COMMENT_QUOTE_LENGTH),
    });
    expect(ok.success).toBe(true);

    expect(
      issues({ ...BASE, anchor: ANCHOR, quote: "q".repeat(MAX_COMMENT_QUOTE_LENGTH + 1) }),
    ).toContainEqual({
      path: ["quote"],
      message: `Quote cannot exceed ${MAX_COMMENT_QUOTE_LENGTH} characters`,
    });
  });

  it("refuses a whitespace-only quote", () => {
    expect(issues({ ...BASE, anchor: ANCHOR, quote: "   " })).toContainEqual({
      path: ["quote"],
      message: "Quote cannot be empty",
    });
  });
});

describe("thread queries and resolving", () => {
  it("open threads: target only, strict", () => {
    expect(getOpenThreadsQuerySchema.parse({ targetType: "DOCUMENT", targetId: "doc-1" })).toEqual(
      { targetType: "DOCUMENT", targetId: "doc-1" },
    );
    expect(
      getOpenThreadsQuerySchema.safeParse({ targetType: "DOCUMENT", targetId: "doc-1", limit: "5" })
        .success,
    ).toBe(false);
  });

  it("resolved threads: paged like the comment list (default limit 20)", () => {
    expect(
      getResolvedThreadsQuerySchema.parse({ targetType: "DOCUMENT", targetId: "doc-1" }).limit,
    ).toBe(20);
  });

  it("resolve: a boolean only", () => {
    expect(resolveCommentSchema.parse({ resolved: true })).toEqual({ resolved: true });
    expect(resolveCommentSchema.parse({ resolved: false })).toEqual({ resolved: false });
    expect(resolveCommentSchema.safeParse({ resolved: "yes" }).success).toBe(false);
    expect(resolveCommentSchema.safeParse({}).success).toBe(false);
    expect(resolveCommentSchema.safeParse({ resolved: true, extra: 1 }).success).toBe(false);
  });
});
