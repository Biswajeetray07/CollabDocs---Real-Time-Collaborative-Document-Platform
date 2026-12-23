import { describe, it, expect, vi, beforeEach } from "vitest";
import { recentDocumentService } from "./recent-document.service.js";
import { recentDocumentRepository } from "./recent-document.repository.js";

vi.mock("./recent-document.repository.js", () => ({
  recentDocumentRepository: { recordOpen: vi.fn(), findRecent: vi.fn() },
}));

const mockRepo = vi.mocked(recentDocumentRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000010";
const OPENED_AT = new Date("2026-12-17T10:00:00.000Z");
const UPDATED_AT = new Date("2026-12-17T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

beforeEach(() => {
  vi.resetAllMocks();
});

describe("RecentDocumentService.recordOpen", () => {
  it("records the open", async () => {
    mockRepo.recordOpen.mockResolvedValue(undefined);

    await recentDocumentService.recordOpen(USER_ID, DOCUMENT_ID);

    expect(mockRepo.recordOpen).toHaveBeenCalledWith(USER_ID, DOCUMENT_ID);
  });

  it("never rejects when the write fails (best-effort)", async () => {
    mockRepo.recordOpen.mockRejectedValue(new Error("foreign key violation"));

    await expect(recentDocumentService.recordOpen(USER_ID, DOCUMENT_ID)).resolves.toBeUndefined();
  });
});

describe("RecentDocumentService.listRecent", () => {
  it("maps records to DTOs in the repository's order, passing the limit through", async () => {
    mockRepo.findRecent.mockResolvedValue([
      {
        lastOpenedAt: OPENED_AT,
        document: {
          id: DOCUMENT_ID,
          name: "Roadmap",
          type: "ROADMAP",
          workspaceId: "ws-1",
          folderId: null,
          createdAt: CREATED_AT,
          updatedAt: UPDATED_AT,
          workspace: { id: "ws-1", name: "Product" },
        },
      },
    ]);

    const result = await recentDocumentService.listRecent(USER_ID, 5);

    expect(mockRepo.findRecent).toHaveBeenCalledWith(USER_ID, 5);
    expect(result).toEqual([
      {
        id: DOCUMENT_ID,
        name: "Roadmap",
        type: "ROADMAP",
        workspaceId: "ws-1",
        workspaceName: "Product",
        folderId: null,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        lastOpenedAt: OPENED_AT,
      },
    ]);
  });

  it("returns an empty list when the user has opened nothing", async () => {
    mockRepo.findRecent.mockResolvedValue([]);

    expect(await recentDocumentService.listRecent(USER_ID, 20)).toEqual([]);
  });
});
