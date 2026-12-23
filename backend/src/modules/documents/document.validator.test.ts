import { describe, it, expect } from "vitest";
import {
  createDocumentSchema,
  listSharedWithMeQuerySchema,
  listDocumentsQuerySchema,
  updateDocumentSchema,
} from "./document.validator.js";
import {
  toSharedWithMeItemDTO,
  toSharedWithMeListDTO,
  toPaginatedSharedWithMeDTO,
  type RawSharedWithMeRecord,
} from "./document.dto.js";
import { DocumentRole } from "../../generated/prisma/client.js";

describe("document type", () => {
  it.each(["DOCUMENT", "ROADMAP", "PRD", "RESEARCH_PAPER", "RESUME", "BLOG_POST"])(
    "a document can be created as %s",
    (type) => {
      expect(createDocumentSchema.parse({ name: "Plan", type })).toEqual({ name: "Plan", type });
    },
  );

  it("is optional when creating", () => {
    expect(createDocumentSchema.parse({ name: "Plan" })).toEqual({ name: "Plan" });
  });

  it.each(["roadmap", "SPREADSHEET", "", null])("rejects %s", (type) => {
    const result = createDocumentSchema.safeParse({ name: "Plan", type });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("Invalid document type");
  });

  it("cannot be changed by a rename", () => {
    expect(updateDocumentSchema.safeParse({ name: "Plan", type: "PRD" }).success).toBe(false);
  });
});

describe("Shared With Me Query Validator", () => {
  it("applies default query values when no parameters are provided", () => {
    const parsed = listSharedWithMeQuerySchema.parse({});

    expect(parsed).toEqual({
      page: 1,
      limit: 20,
      search: undefined,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });
  });

  it("accepts valid numeric page and limit parameters", () => {
    const parsed = listSharedWithMeQuerySchema.parse({
      page: 3,
      limit: 50,
    });

    expect(parsed.page).toBe(3);
    expect(parsed.limit).toBe(50);
  });

  it("coerces string query parameters into numbers for page and limit", () => {
    const parsed = listSharedWithMeQuerySchema.parse({
      page: "5",
      limit: "25",
    });

    expect(parsed.page).toBe(5);
    expect(parsed.limit).toBe(25);
  });

  it("accepts maximum limit of 100", () => {
    const parsed = listSharedWithMeQuerySchema.parse({
      limit: 100,
    });

    expect(parsed.limit).toBe(100);
  });

  it("rejects limit exceeding 100", () => {
    const result = listSharedWithMeQuerySchema.safeParse({
      limit: 101,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe("Limit cannot exceed 100");
    }
  });

  it("rejects zero and negative page numbers", () => {
    const zeroResult = listSharedWithMeQuerySchema.safeParse({ page: 0 });
    expect(zeroResult.success).toBe(false);
    if (!zeroResult.success) {
      expect(zeroResult.error.issues[0].message).toBe("Page must be at least 1");
    }

    const negativeResult = listSharedWithMeQuerySchema.safeParse({ page: -1 });
    expect(negativeResult.success).toBe(false);
    if (!negativeResult.success) {
      expect(negativeResult.error.issues[0].message).toBe("Page must be at least 1");
    }
  });

  it("rejects zero and negative limit numbers", () => {
    const zeroResult = listSharedWithMeQuerySchema.safeParse({ limit: 0 });
    expect(zeroResult.success).toBe(false);
    if (!zeroResult.success) {
      expect(zeroResult.error.issues[0].message).toBe("Limit must be at least 1");
    }

    const negativeResult = listSharedWithMeQuerySchema.safeParse({ limit: -10 });
    expect(negativeResult.success).toBe(false);
    if (!negativeResult.success) {
      expect(negativeResult.error.issues[0].message).toBe("Limit must be at least 1");
    }
  });

  it("rejects non-integer page and limit values", () => {
    const floatPage = listSharedWithMeQuerySchema.safeParse({ page: 2.5 });
    expect(floatPage.success).toBe(false);
    if (!floatPage.success) {
      expect(floatPage.error.issues[0].message).toBe("Page must be an integer");
    }

    const floatLimit = listSharedWithMeQuerySchema.safeParse({ limit: 12.3 });
    expect(floatLimit.success).toBe(false);
    if (!floatLimit.success) {
      expect(floatLimit.error.issues[0].message).toBe("Limit must be an integer");
    }

    const nonNumeric = listSharedWithMeQuerySchema.safeParse({ page: "abc" });
    expect(nonNumeric.success).toBe(false);
  });

  it("trims whitespace from valid search parameter", () => {
    const parsed = listSharedWithMeQuerySchema.parse({
      search: "   Product Requirements Doc   ",
    });

    expect(parsed.search).toBe("Product Requirements Doc");
  });

  it("handles empty search string by transforming to undefined", () => {
    const emptyParsed = listSharedWithMeQuerySchema.parse({
      search: "",
    });
    expect(emptyParsed.search).toBeUndefined();

    const whitespaceParsed = listSharedWithMeQuerySchema.parse({
      search: "       ",
    });
    expect(whitespaceParsed.search).toBeUndefined();
  });

  it("accepts valid sortBy values: sharedAt and updatedAt", () => {
    const sortBySharedAt = listSharedWithMeQuerySchema.parse({
      sortBy: "sharedAt",
    });
    expect(sortBySharedAt.sortBy).toBe("sharedAt");

    const sortByUpdatedAt = listSharedWithMeQuerySchema.parse({
      sortBy: "updatedAt",
    });
    expect(sortByUpdatedAt.sortBy).toBe("updatedAt");
  });

  it("rejects invalid sortBy values", () => {
    const result = listSharedWithMeQuerySchema.safeParse({
      sortBy: "createdAt",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe(
        "SortBy must be either 'sharedAt' or 'updatedAt'",
      );
    }

    const randomFieldResult = listSharedWithMeQuerySchema.safeParse({
      sortBy: "name",
    });
    expect(randomFieldResult.success).toBe(false);
  });

  it("accepts valid sortOrder values: asc and desc", () => {
    const ascParsed = listSharedWithMeQuerySchema.parse({
      sortOrder: "asc",
    });
    expect(ascParsed.sortOrder).toBe("asc");

    const descParsed = listSharedWithMeQuerySchema.parse({
      sortOrder: "desc",
    });
    expect(descParsed.sortOrder).toBe("desc");
  });

  it("rejects invalid sortOrder values", () => {
    const result = listSharedWithMeQuerySchema.safeParse({
      sortOrder: "ascending",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toBe(
        "SortOrder must be either 'asc' or 'desc'",
      );
    }
  });
});

describe("listDocumentsQuerySchema (API-02)", () => {
  const FOLDER_ID = "00000000-0000-4000-8000-000000000020";
  const MESSAGE = 'folderId must be "root" or a valid folder ID';

  it("accepts an omitted folderId (list all documents)", () => {
    expect(listDocumentsQuerySchema.parse({})).toEqual({ folderId: undefined });
  });

  it.each(["root", FOLDER_ID])("accepts folderId=%s unchanged", (folderId) => {
    expect(listDocumentsQuerySchema.parse({ folderId })).toEqual({ folderId });
  });

  it("ignores unrelated query parameters", () => {
    expect(listDocumentsQuerySchema.parse({ folderId: "root", _: "123", sort: "name" })).toEqual({
      folderId: "root",
    });
  });

  it.each([
    ["the string null", "null"],
    ["an empty value", ""],
    ["incorrect sentinel casing", "ROOT"],
    ["mixed sentinel casing", "Root"],
    ["a malformed UUID", "not-a-uuid"],
    ["a truncated UUID", "00000000-0000-4000-8000-00000000002"],
    ["a repeated parameter (array)", [FOLDER_ID, FOLDER_ID]],
    ["a non-string value", 42],
  ])("rejects %s", (_label, folderId) => {
    const result = listDocumentsQuerySchema.safeParse({ folderId });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["folderId"], message: MESSAGE }),
    ]);
  });
});

describe("Shared With Me DTO Mappings", () => {
  const sampleSharedRecord: RawSharedWithMeRecord = {
    documentId: "doc-uuid-100",
    role: DocumentRole.COMMENTER,
    createdAt: new Date("2026-10-10T08:30:00.000Z"),
    document: {
      id: "doc-uuid-100",
      workspaceId: "workspace-uuid-10",
      name: "Q4 Roadmap",
      type: "ROADMAP",
      updatedAt: new Date("2026-10-25T15:45:00.000Z"),
      createdBy: {
        id: "owner-uuid-400",
        name: "Alice Owner",
        email: "alice@example.com",
      },
    },
    sharedBy: {
      id: "sharer-uuid-300",
      name: "Bob Sharer",
      email: "bob@example.com",
    },
  };

  it("maps raw record to clean public SharedWithMeItemDTO with owner and sharer", () => {
    const dto = toSharedWithMeItemDTO(sampleSharedRecord);

    expect(dto).toEqual({
      documentId: "doc-uuid-100",
      workspaceId: "workspace-uuid-10",
      name: "Q4 Roadmap",
      type: "ROADMAP",
      owner: {
        id: "owner-uuid-400",
        name: "Alice Owner",
        email: "alice@example.com",
      },
      sharedBy: {
        id: "sharer-uuid-300",
        name: "Bob Sharer",
        email: "bob@example.com",
      },
      permission: DocumentRole.COMMENTER,
      sharedAt: new Date("2026-10-10T08:30:00.000Z"),
      updatedAt: new Date("2026-10-25T15:45:00.000Z"),
    });
  });

  it("safely handles null sharedBy for historical records", () => {
    const historicalRecord: RawSharedWithMeRecord = {
      ...sampleSharedRecord,
      sharedBy: null,
    };

    const dto = toSharedWithMeItemDTO(historicalRecord);

    expect(dto.sharedBy).toBeNull();
    expect(dto.documentId).toBe("doc-uuid-100");
    expect(dto.name).toBe("Q4 Roadmap");
    expect(dto.owner).toEqual({
      id: "owner-uuid-400",
      name: "Alice Owner",
      email: "alice@example.com",
    });
  });

  it("transforms an array of records using toSharedWithMeListDTO", () => {
    const list = toSharedWithMeListDTO([sampleSharedRecord]);

    expect(list).toHaveLength(1);
    expect(list[0].documentId).toBe("doc-uuid-100");
    expect(list[0].permission).toBe(DocumentRole.COMMENTER);
  });

  it("constructs paginated response DTO with accurate metadata using toPaginatedSharedWithMeDTO", () => {
    const paginated = toPaginatedSharedWithMeDTO(
      [sampleSharedRecord],
      45, // total records
      3,  // current page
      20, // limit
    );

    expect(paginated).toEqual({
      documents: [
        expect.objectContaining({
          documentId: "doc-uuid-100",
          name: "Q4 Roadmap",
        }),
      ],
      total: 45,
      page: 3,
      limit: 20,
      totalPages: 3, // Math.ceil(45 / 20) = 3
    });
  });

  it("calculates 0 totalPages when total is 0", () => {
    const paginated = toPaginatedSharedWithMeDTO([], 0, 1, 20);

    expect(paginated).toEqual({
      documents: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    });
  });
});

