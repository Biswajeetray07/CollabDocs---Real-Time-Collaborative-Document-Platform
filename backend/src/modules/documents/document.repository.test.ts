import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  DocumentRepository,
  SHARED_WITH_ME_INCLUDE,
  type SharedWithMeRecord,
} from "./document.repository.js";
import { DocumentRole } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

// Mock prisma for testing default client behavior
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    document: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    documentAccess: {
      findMany: vi.fn(),
      count: vi.fn(),
    },
  },
}));

/**
 * Expected Shared With Me filter (API-10): the recipient's overrides, restricted to documents
 * in workspaces where the recipient is currently an EDITOR or VIEWER (active overrides only),
 * plus the optional case-insensitive title search.
 */
function sharedWhere(userId: string, search?: string) {
  return {
    userId,
    document: {
      ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
      workspace: {
        memberships: {
          some: { userId, role: { in: ["EDITOR", "VIEWER"] } },
        },
      },
    },
  };
}

describe("DocumentRepository - Shared With Me", () => {
  let repository: DocumentRepository;
  let mockClient: any;

  const mockSharedRecord = (overrides: Partial<SharedWithMeRecord> = {}): SharedWithMeRecord => ({
    id: "access-1",
    documentId: "doc-1",
    userId: "recipient-user-1",
    role: DocumentRole.VIEWER,
    sharedById: "sharer-user-1",
    lastModifiedById: null,
    createdAt: new Date("2026-10-01T10:00:00.000Z"),
    updatedAt: new Date("2026-10-01T10:00:00.000Z"),
    document: {
      id: "doc-1",
      workspaceId: "ws-1",
      folderId: null,
      name: "Quarterly Strategy Plan",
      type: "DOCUMENT",
      createdById: "owner-user-1",
      createdAt: new Date("2026-09-01T10:00:00.000Z"),
      updatedAt: new Date("2026-10-15T12:00:00.000Z"),
      createdBy: {
        id: "owner-user-1",
        name: "Alice Owner",
        email: "alice@example.com",
      },
    },
    sharedBy: {
      id: "sharer-user-1",
      name: "Bob Sharer",
      email: "bob@example.com",
    },
    ...overrides,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mockClient = {
      document: {
        create: vi.fn(),
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
      },
      documentAccess: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
    };
    repository = new DocumentRepository();
  });

  it("escapes wildcards in names, so they only match themselves", async () => {
    await repository.findByNameInLocation("ws-1", null, " Notes_1 ", mockClient);
    await repository.countSharedWithMe("recipient-user-1", "100%", mockClient);

    expect(mockClient.document.findFirst).toHaveBeenCalledWith({
      where: {
        workspaceId: "ws-1",
        folderId: null,
        name: { equals: "Notes\\_1", mode: "insensitive" },
      },
    });
    expect(mockClient.documentAccess.count).toHaveBeenCalledWith({
      where: sharedWhere("recipient-user-1", "100\\%"),
    });
  });

  describe("findSharedWithMe()", () => {
    it("retrieves direct documents shared with the specified user", async () => {
      const records = [mockSharedRecord()];
      mockClient.documentAccess.findMany.mockResolvedValue(records);

      const result = await repository.findSharedWithMe("recipient-user-1", {}, mockClient);

      expect(result).toEqual(records);
      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
        include: SHARED_WITH_ME_INCLUDE,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
    });

    it("does not return documents accessible only through workspace membership", async () => {
      // The query targets documentAccess exclusively with the recipient userId.
      // Workspace documents without a direct DocumentAccess entry for the user are never queried.
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      const result = await repository.findSharedWithMe("recipient-user-1", {}, mockClient);

      expect(result).toEqual([]);
      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
        include: SHARED_WITH_ME_INCLUDE,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      // Document table unscoped queries must never be triggered
      expect(mockClient.document.findMany).not.toHaveBeenCalled();
    });

    it("filters by document title with case-insensitive search", async () => {
      const records = [mockSharedRecord({ document: { ...mockSharedRecord().document, name: "Project Alpha Plan" } })];
      mockClient.documentAccess.findMany.mockResolvedValue(records);

      const result = await repository.findSharedWithMe(
        "recipient-user-1",
        { search: "alpha plan" },
        mockClient,
      );

      expect(result).toEqual(records);
      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1", "alpha plan"),
        include: SHARED_WITH_ME_INCLUDE,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
    });

    it("trims whitespace from search query and omits name filter when search is empty or whitespace", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      // Test whitespace trimming
      await repository.findSharedWithMe(
        "recipient-user-1",
        { search: "   trimmed term   " },
        mockClient,
      );
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: sharedWhere("recipient-user-1", "trimmed term"),
        }),
      );

      // Test empty string
      await repository.findSharedWithMe("recipient-user-1", { search: "" }, mockClient);
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: sharedWhere("recipient-user-1"),
        }),
      );

      // Test whitespace-only string
      await repository.findSharedWithMe("recipient-user-1", { search: "   " }, mockClient);
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: sharedWhere("recipient-user-1"),
        }),
      );
    });

    it("sorts by sharedAt ascending and descending with stable secondary tie-breaker", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      // Default (no options) -> sharedAt desc
      await repository.findSharedWithMe("recipient-user-1", {}, mockClient);
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
      );

      // Explicit sharedAt desc
      await repository.findSharedWithMe(
        "recipient-user-1",
        { sortBy: "sharedAt", sortOrder: "desc" },
        mockClient,
      );
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        }),
      );

      // Explicit sharedAt asc
      await repository.findSharedWithMe(
        "recipient-user-1",
        { sortBy: "sharedAt", sortOrder: "asc" },
        mockClient,
      );
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
      );
    });

    it("sorts by updatedAt ascending and descending with stable secondary tie-breaker", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      // updatedAt desc
      await repository.findSharedWithMe(
        "recipient-user-1",
        { sortBy: "updatedAt", sortOrder: "desc" },
        mockClient,
      );
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ document: { updatedAt: "desc" } }, { id: "desc" }],
        }),
      );

      // updatedAt asc
      await repository.findSharedWithMe(
        "recipient-user-1",
        { sortBy: "updatedAt", sortOrder: "asc" },
        mockClient,
      );
      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          orderBy: [{ document: { updatedAt: "asc" } }, { id: "asc" }],
        }),
      );
    });

    it("applies pagination (skip and take) correctly at database query level", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      await repository.findSharedWithMe(
        "recipient-user-1",
        { skip: 20, take: 10 },
        mockClient,
      );

      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
        include: SHARED_WITH_ME_INCLUDE,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: 20,
        take: 10,
      });

      // Also verify skip = 0 is passed correctly (not falsy omitted)
      await repository.findSharedWithMe(
        "recipient-user-1",
        { skip: 0, take: 20 },
        mockClient,
      );

      expect(mockClient.documentAccess.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          skip: 0,
          take: 20,
        }),
      );
    });

    it("includes owner and sharer information in the query and returns them", async () => {
      const record = mockSharedRecord();
      mockClient.documentAccess.findMany.mockResolvedValue([record]);

      const result = await repository.findSharedWithMe("recipient-user-1", {}, mockClient);

      expect(result).toHaveLength(1);
      const item = result[0];
      expect(item.document.createdBy).toEqual({
        id: "owner-user-1",
        name: "Alice Owner",
        email: "alice@example.com",
      });
      expect(item.sharedBy).toEqual({
        id: "sharer-user-1",
        name: "Bob Sharer",
        email: "bob@example.com",
      });
      expect(item.role).toBe(DocumentRole.VIEWER);
      expect(item.createdAt).toEqual(new Date("2026-10-01T10:00:00.000Z"));
      expect(item.document.updatedAt).toEqual(new Date("2026-10-15T12:00:00.000Z"));

      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            document: {
              include: {
                createdBy: {
                  select: { id: true, name: true, email: true },
                },
              },
            },
            sharedBy: {
              select: { id: true, name: true, email: true },
            },
          },
        }),
      );
    });

    it("handles null sharedBy for historical records safely without error or omission", async () => {
      const historicalRecord = mockSharedRecord({
        sharedById: null,
        sharedBy: null,
      });
      mockClient.documentAccess.findMany.mockResolvedValue([historicalRecord]);

      const result = await repository.findSharedWithMe("recipient-user-1", {}, mockClient);

      expect(result).toHaveLength(1);
      expect(result[0].sharedById).toBeNull();
      expect(result[0].sharedBy).toBeNull();
      expect(result[0].document.name).toBe("Quarterly Strategy Plan");
    });

    it("returns an empty result when no direct shares exist", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      const result = await repository.findSharedWithMe("recipient-without-shares", {}, mockClient);

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    it("defaults to global prisma client when client is not passed", async () => {
      const records = [mockSharedRecord()];
      vi.mocked(prisma.documentAccess.findMany).mockResolvedValue(records as any);

      const result = await repository.findSharedWithMe("recipient-user-1");

      expect(result).toEqual(records);
      expect(prisma.documentAccess.findMany).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
        include: SHARED_WITH_ME_INCLUDE,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
    });
  });

  describe("countSharedWithMe()", () => {
    it("returns an accurate total count without search filter", async () => {
      mockClient.documentAccess.count.mockResolvedValue(5);

      const count = await repository.countSharedWithMe("recipient-user-1", undefined, mockClient);

      expect(count).toBe(5);
      expect(mockClient.documentAccess.count).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
      });
    });

    it("returns an accurate count filtered by case-insensitive document title search", async () => {
      mockClient.documentAccess.count.mockResolvedValue(2);

      const count = await repository.countSharedWithMe("recipient-user-1", "strategy", mockClient);

      expect(count).toBe(2);
      expect(mockClient.documentAccess.count).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1", "strategy"),
      });
    });

    it("trims whitespace from search in countSharedWithMe", async () => {
      mockClient.documentAccess.count.mockResolvedValue(3);

      await repository.countSharedWithMe("recipient-user-1", "   plan   ", mockClient);

      expect(mockClient.documentAccess.count).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1", "plan"),
      });
    });

    it("returns 0 when no direct shares exist", async () => {
      mockClient.documentAccess.count.mockResolvedValue(0);

      const count = await repository.countSharedWithMe("empty-user", undefined, mockClient);

      expect(count).toBe(0);
    });

    it("defaults to global prisma client when client is not passed", async () => {
      vi.mocked(prisma.documentAccess.count).mockResolvedValue(4);

      const count = await repository.countSharedWithMe("recipient-user-1");

      expect(count).toBe(4);
      expect(prisma.documentAccess.count).toHaveBeenCalledWith({
        where: sharedWhere("recipient-user-1"),
      });
    });
  });

  describe("API-10: only active overrides are listed", () => {
    it("requires a current EDITOR/VIEWER membership of the recipient in the document's workspace", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);

      await repository.findSharedWithMe("recipient-user-1", {}, mockClient);

      const where = mockClient.documentAccess.findMany.mock.calls[0][0].where;
      // Membership is matched for the same user as the override, never another user
      expect(where.document.workspace.memberships.some.userId).toBe("recipient-user-1");
      // OWNER/ADMIN (dormant overrides) and non-members (no membership row) are excluded
      expect(where.document.workspace.memberships.some.role.in).toEqual(["EDITOR", "VIEWER"]);
      expect(where.document.workspace.memberships.some.role.in).not.toContain("OWNER");
      expect(where.document.workspace.memberships.some.role.in).not.toContain("ADMIN");
    });

    it("list and count use the identical filter, so pagination totals exclude dormant overrides", async () => {
      mockClient.documentAccess.findMany.mockResolvedValue([]);
      mockClient.documentAccess.count.mockResolvedValue(0);

      for (const search of [undefined, "plan"]) {
        await repository.findSharedWithMe("recipient-user-1", { search }, mockClient);
        await repository.countSharedWithMe("recipient-user-1", search, mockClient);

        expect(mockClient.documentAccess.count.mock.lastCall[0].where).toEqual(
          mockClient.documentAccess.findMany.mock.lastCall[0].where,
        );
      }
    });
  });
});

// API-09: a document is created together with its empty content row.
describe("DocumentRepository.create — content initialized with the document (API-09)", () => {
  const repository = new DocumentRepository();
  const input = {
    workspaceId: "ws-1",
    name: "Plan",
    folderId: null,
    createdById: "user-1",
  };
  const created = {
    id: "doc-1",
    ...input,
    createdAt: new Date("2026-11-11T00:00:00.000Z"),
    updatedAt: new Date("2026-11-11T00:00:00.000Z"),
  };
  const expectedArgs = {
    data: {
      workspaceId: "ws-1",
      name: "Plan",
      folderId: null,
      createdById: "user-1",
      content: {
        create: {
          content: {},
          revision: 1,
        },
      },
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates the document and a nested content row ({} at revision 1) on the supplied transaction client", async () => {
    const tx = { document: { create: vi.fn().mockResolvedValue(created) } };

    const result = await repository.create(input, tx as any);

    expect(tx.document.create).toHaveBeenCalledTimes(1);
    expect(tx.document.create).toHaveBeenCalledWith(expectedArgs);
    expect(vi.mocked(prisma.document.create)).not.toHaveBeenCalled();
    // Return behavior is unchanged: the created document itself
    expect(result).toBe(created);
  });

  it("stores the document's type when one is given", async () => {
    const tx = { document: { create: vi.fn().mockResolvedValue(created) } };

    await repository.create({ ...input, type: "ROADMAP" }, tx as any);

    expect(tx.document.create).toHaveBeenCalledWith({
      data: { ...expectedArgs.data, type: "ROADMAP" },
    });
  });

  it("starts a PRD with its sections, each with an empty line or requirement to write in", async () => {
    const tx = { document: { create: vi.fn().mockResolvedValue(created) } };

    await repository.create({ ...input, type: "PRD" }, tx as any);

    const { content, revision } = tx.document.create.mock.calls[0][0].data.content.create;
    expect(revision).toBe(1);
    expect(content.type).toBe("doc");
    expect(content.content.slice(0, 2)).toEqual([
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Problem" }] },
      { type: "paragraph" },
    ]);
    const headings = content.content.filter((node: any) => node.type === "heading");
    expect(headings.map((node: any) => node.content[0].text)).toEqual([
      "Problem",
      "Goals",
      "Non-goals",
      "Users",
      "Requirements",
      "Success metrics",
      "Milestones",
      "Open questions",
    ]);
    const lists = content.content.filter((node: any) => node.type === "requirementList");
    expect(lists).toEqual([
      {
        type: "requirementList",
        content: [
          {
            type: "requirement",
            attrs: { number: 1, priority: "MUST", status: "TODO" },
            content: [{ type: "paragraph" }],
          },
        ],
      },
    ]);
  });

  it("uses the same nested create on the default client", async () => {
    vi.mocked(prisma.document.create).mockResolvedValue(created as any);

    await repository.create({ ...input, folderId: undefined });

    expect(vi.mocked(prisma.document.create)).toHaveBeenCalledWith(expectedArgs);
  });
});

