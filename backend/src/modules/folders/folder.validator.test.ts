import { describe, it, expect } from "vitest";
import { listFoldersQuerySchema } from "./folder.validator.js";

describe("listFoldersQuerySchema (API-02)", () => {
  const PARENT_FOLDER_ID = "00000000-0000-4000-8000-000000000020";
  const MESSAGE = 'parentFolderId must be "root" or a valid folder ID';

  it("accepts an omitted parentFolderId (list all folders)", () => {
    expect(listFoldersQuerySchema.parse({})).toEqual({ parentFolderId: undefined });
  });

  it.each(["root", PARENT_FOLDER_ID])("accepts parentFolderId=%s unchanged", (parentFolderId) => {
    expect(listFoldersQuerySchema.parse({ parentFolderId })).toEqual({ parentFolderId });
  });

  it("ignores unrelated query parameters", () => {
    expect(
      listFoldersQuerySchema.parse({ parentFolderId: "root", _: "123", sort: "name" }),
    ).toEqual({ parentFolderId: "root" });
  });

  it.each([
    ["the string null", "null"],
    ["an empty value", ""],
    ["incorrect sentinel casing", "ROOT"],
    ["mixed sentinel casing", "Root"],
    ["a malformed UUID", "not-a-uuid"],
    ["a truncated UUID", "00000000-0000-4000-8000-00000000002"],
    ["a repeated parameter (array)", [PARENT_FOLDER_ID, PARENT_FOLDER_ID]],
    ["a non-string value", 42],
  ])("rejects %s", (_label, parentFolderId) => {
    const result = listFoldersQuerySchema.safeParse({ parentFolderId });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ path: ["parentFolderId"], message: MESSAGE }),
    ]);
  });
});
