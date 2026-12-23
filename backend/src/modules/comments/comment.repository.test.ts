import { describe, it, expect, vi, beforeEach } from "vitest";
import { CommentRepository } from "./comment.repository.js";
import { prisma } from "../../lib/prisma.js";
import { CommentTargetType } from "../../generated/prisma/client.js";

// API-03C: keyset pagination of a target's comments.
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    comment: {
      findMany: vi.fn(),
    },
  },
}));

const mockFindMany = vi.mocked(prisma.comment.findMany) as unknown as ReturnType<typeof vi.fn>;

const DOC_ID = "doc-1";
const ORDER = [{ createdAt: "desc" }, { id: "desc" }];
// Every page carries each comment's author and resolver (name and email only)
const PERSON = { select: { id: true, name: true, email: true } };
const INCLUDE_AUTHOR = { author: PERSON, resolvedBy: PERSON };
const T1 = new Date("2026-06-15T12:00:03.000Z");
const T2 = new Date("2026-06-15T12:00:02.000Z");
const T3 = new Date("2026-06-15T12:00:01.000Z");

function comment(id: string, createdAt: Date) {
  return {
    id,
    content: `comment ${id}`,
    authorId: "user-1",
    targetType: CommentTargetType.DOCUMENT,
    targetId: DOC_ID,
    createdAt,
    updatedAt: createdAt,
  };
}

const repository = new CommentRepository();

beforeEach(() => {
  vi.resetAllMocks();
  mockFindMany.mockResolvedValue([]);
});

function lastQuery() {
  expect(mockFindMany).toHaveBeenCalledTimes(1);
  return mockFindMany.mock.calls[0][0];
}

describe("CommentRepository.findPageByTarget (API-03C)", () => {
  it("first page: filters by target only, keyset order, take = default 20 + 1", async () => {
    await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID);

    expect(lastQuery()).toEqual({
      where: { targetType: CommentTargetType.DOCUMENT, targetId: DOC_ID },
      orderBy: ORDER,
      include: INCLUDE_AUTHOR,
      take: 21,
    });
  });

  it("treats a null cursor as the first page", async () => {
    await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 5, cursor: null });

    expect(lastQuery()).toEqual({
      where: { targetType: CommentTargetType.DOCUMENT, targetId: DOC_ID },
      orderBy: ORDER,
      include: INCLUDE_AUTHOR,
      take: 6,
    });
  });

  it("subsequent page: keeps the target filter and adds the keyset predicate", async () => {
    const cursor = { createdAt: T2, id: "00000000-0000-4000-8000-000000000002" };

    await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 10, cursor });

    expect(lastQuery()).toEqual({
      where: {
        targetType: CommentTargetType.DOCUMENT,
        targetId: DOC_ID,
        OR: [
          { createdAt: { lt: T2 } },
          { createdAt: T2, id: { lt: cursor.id } },
        ],
      },
      orderBy: ORDER,
      include: INCLUDE_AUTHOR,
      take: 11,
    });
  });

  it("returns the first `limit` rows, hasMore, and a nextCursor from the last RETURNED row", async () => {
    mockFindMany.mockResolvedValue([comment("c3", T1), comment("c2", T2), comment("c1-extra", T3)]);

    const page = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 2 });

    expect(page.items.map((c) => c.id)).toEqual(["c3", "c2"]);
    expect(page.hasMore).toBe(true);
    expect(page.nextCursor).toEqual({ createdAt: T2, id: "c2" });
  });

  it("final page: exactly `limit` rows means no more pages and no cursor", async () => {
    mockFindMany.mockResolvedValue([comment("c2", T2), comment("c1", T3)]);

    const page = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 2 });

    expect(page).toEqual({
      items: [comment("c2", T2), comment("c1", T3)],
      hasMore: false,
      nextCursor: null,
    });
  });

  it("final page: fewer than `limit` rows means no more pages and no cursor", async () => {
    mockFindMany.mockResolvedValue([comment("c1", T3)]);

    const page = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 20 });

    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
  });

  it("empty page", async () => {
    const page = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID);

    expect(page).toEqual({ items: [], hasMore: false, nextCursor: null });
  });

  it("equal timestamps: the cursor carries the id, and the next page continues below it", async () => {
    const ids = [
      "00000000-0000-4000-8000-000000000003",
      "00000000-0000-4000-8000-000000000002",
      "00000000-0000-4000-8000-000000000001",
    ];
    mockFindMany.mockResolvedValueOnce(ids.map((id) => comment(id, T1)));

    const first = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit: 2 });

    expect(first.items.map((c) => c.id)).toEqual([ids[0], ids[1]]);
    expect(first.nextCursor).toEqual({ createdAt: T1, id: ids[1] });

    mockFindMany.mockClear();
    mockFindMany.mockResolvedValueOnce([comment(ids[2]!, T1)]);
    const second = await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, {
      limit: 2,
      cursor: first.nextCursor,
    });

    // Same timestamp: only rows with a smaller id qualify, so ids[1] is not repeated
    expect(lastQuery().where.OR).toEqual([
      { createdAt: { lt: T1 } },
      { createdAt: T1, id: { lt: ids[1] } },
    ]);
    expect(second.items.map((c) => c.id)).toEqual([ids[2]]);
    expect(second.hasMore).toBe(false);
  });

  it.each([
    ["omitted", undefined, 21],
    ["0 (clamped to 1)", 0, 2],
    ["negative (clamped to 1)", -5, 2],
    ["above the maximum (clamped to 50)", 500, 51],
    ["fractional (truncated)", 2.9, 3],
    ["NaN (default)", Number.NaN, 21],
  ])("never runs an unbounded query: limit %s gives take %i", async (_label, limit, take) => {
    await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, { limit });

    expect(lastQuery().take).toBe(take);
  });

  it("uses the supplied client instead of the default prisma client", async () => {
    const client = { comment: { findMany: vi.fn().mockResolvedValue([]) } };

    await repository.findPageByTarget(CommentTargetType.DOCUMENT, DOC_ID, {}, client as any);

    expect(client.comment.findMany).toHaveBeenCalledTimes(1);
    expect(mockFindMany).not.toHaveBeenCalled();
  });
});
