import { describe, it, expect, vi } from "vitest";
import { toDocumentSearchResultDTO } from "./search.dto.js";
import { containsPattern, type DocumentSearchRow } from "./search.repository.js";

vi.mock("../../lib/prisma.js", () => ({ prisma: {}, default: {} }));

const UPDATED_AT = new Date("2026-12-17T09:00:00.000Z");

function row(overrides: Partial<DocumentSearchRow> = {}): DocumentSearchRow {
  return {
    id: "doc-1",
    name: "Roadmap",
    type: "DOCUMENT",
    workspaceId: "ws-1",
    workspaceName: "Product",
    folderId: null,
    updatedAt: UPDATED_AT,
    nameMatch: false,
    contentMatch: true,
    snippetStart: 1,
    snippetText: "the whole text",
    textLength: 14,
    ...overrides,
  };
}

describe("containsPattern", () => {
  it("wraps the term for a match anywhere", () => {
    expect(containsPattern("plan")).toBe("%plan%");
  });

  it("escapes LIKE wildcards and the escape character so they match literally", () => {
    expect(containsPattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });
});

describe("toDocumentSearchResultDTO", () => {
  it("lists every field that matched", () => {
    expect(toDocumentSearchResultDTO(row({ nameMatch: true })).matchedIn).toEqual(["name", "content"]);
    expect(toDocumentSearchResultDTO(row()).matchedIn).toEqual(["content"]);
  });

  it("returns the whole text as the snippet when nothing was cut", () => {
    expect(toDocumentSearchResultDTO(row()).snippet).toBe("the whole text");
  });

  it("marks text cut before and after the snippet", () => {
    const dto = toDocumentSearchResultDTO(
      row({ snippetStart: 11, snippetText: "middle part", textLength: 40 }),
    );

    expect(dto.snippet).toBe("…middle part…");
  });

  it("marks only the start as cut when the snippet reaches the end of the text", () => {
    const dto = toDocumentSearchResultDTO(
      row({ snippetStart: 5, snippetText: "the end", textLength: 11 }),
    );

    expect(dto.snippet).toBe("…the end");
  });

  it("has no snippet when only the name matched", () => {
    const dto = toDocumentSearchResultDTO(
      row({ nameMatch: true, contentMatch: false, snippetStart: null, snippetText: null }),
    );

    expect(dto.matchedIn).toEqual(["name"]);
    expect(dto.snippet).toBeNull();
  });

  it("exposes only the public fields", () => {
    expect(Object.keys(toDocumentSearchResultDTO(row())).sort()).toEqual(
      [
        "folderId",
        "id",
        "matchedIn",
        "name",
        "snippet",
        "type",
        "updatedAt",
        "workspaceId",
        "workspaceName",
      ],
    );
  });
});
