import { describe, it, expect, vi, beforeEach } from "vitest";
import { searchService } from "./search.service.js";
import { searchRepository } from "./search.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { NotFoundError } from "../../errors/app.error.js";

vi.mock("./search.repository.js", () => ({
  searchRepository: { searchDocuments: vi.fn(), searchFolders: vi.fn() },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: { findMembership: vi.fn() },
}));

const mockSearch = vi.mocked(searchRepository);
const mockMembership = vi.mocked(membershipRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";
const UPDATED_AT = new Date("2026-12-17T09:00:00.000Z");
const QUERY = { q: "plan", limit: 10, in: "all" as const };

beforeEach(() => {
  vi.resetAllMocks();
  mockSearch.searchDocuments.mockResolvedValue([
    {
      id: "doc-1",
      name: "Plan",
      type: "PRD",
      workspaceId: WORKSPACE_ID,
      workspaceName: "Product",
      folderId: null,
      updatedAt: UPDATED_AT,
      nameMatch: true,
      contentMatch: false,
      snippetStart: null,
      snippetText: null,
      textLength: 0,
    },
  ]);
  mockSearch.searchFolders.mockResolvedValue([
    {
      id: "folder-1",
      name: "Plans",
      workspaceId: WORKSPACE_ID,
      workspaceName: "Product",
      parentFolderId: null,
      updatedAt: UPDATED_AT,
    },
  ]);
});

describe("SearchService.searchAll", () => {
  it("searches all the user's workspaces (no workspace filter) and maps both result lists", async () => {
    const result = await searchService.searchAll(USER_ID, QUERY);

    expect(mockSearch.searchDocuments).toHaveBeenCalledWith({ userId: USER_ID }, "plan", 10, "all");
    expect(mockSearch.searchFolders).toHaveBeenCalledWith({ userId: USER_ID }, "plan", 10, "all");
    expect(mockMembership.findMembership).not.toHaveBeenCalled();
    expect(result).toEqual({
      query: "plan",
      documents: [
        {
          id: "doc-1",
          name: "Plan",
          type: "PRD",
          workspaceId: WORKSPACE_ID,
          workspaceName: "Product",
          folderId: null,
          updatedAt: UPDATED_AT,
          matchedIn: ["name"],
          snippet: null,
        },
      ],
      folders: [
        {
          id: "folder-1",
          name: "Plans",
          workspaceId: WORKSPACE_ID,
          workspaceName: "Product",
          parentFolderId: null,
          updatedAt: UPDATED_AT,
        },
      ],
    });
  });
});

describe("SearchService.searchWorkspace", () => {
  it("checks membership, then searches only that workspace", async () => {
    mockMembership.findMembership.mockResolvedValue({ role: "VIEWER" } as never);

    await searchService.searchWorkspace(WORKSPACE_ID, USER_ID, QUERY);

    expect(mockMembership.findMembership).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID);
    const scope = { userId: USER_ID, workspaceId: WORKSPACE_ID };
    expect(mockSearch.searchDocuments).toHaveBeenCalledWith(scope, "plan", 10, "all");
    expect(mockSearch.searchFolders).toHaveBeenCalledWith(scope, "plan", 10, "all");
  });

  it("passes a names-only search (the search bars) to both lists", async () => {
    mockMembership.findMembership.mockResolvedValue({ role: "VIEWER" } as never);

    await searchService.searchWorkspace(WORKSPACE_ID, USER_ID, { ...QUERY, in: "name" });

    const scope = { userId: USER_ID, workspaceId: WORKSPACE_ID };
    expect(mockSearch.searchDocuments).toHaveBeenCalledWith(scope, "plan", 10, "name");
    expect(mockSearch.searchFolders).toHaveBeenCalledWith(scope, "plan", 10, "name");
  });

  it("returns 404 Workspace not found to a non-member without searching", async () => {
    mockMembership.findMembership.mockResolvedValue(null);

    const error = await searchService.searchWorkspace(WORKSPACE_ID, USER_ID, QUERY).catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.message).toBe("Workspace not found");
    expect(mockSearch.searchDocuments).not.toHaveBeenCalled();
    expect(mockSearch.searchFolders).not.toHaveBeenCalled();
  });
});
