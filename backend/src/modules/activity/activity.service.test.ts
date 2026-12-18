import { describe, it, expect, vi, beforeEach } from "vitest";
import { activityService } from "./activity.service.js";
import { activityRepository } from "./activity.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { encodeTimestampIdCursor } from "../../lib/pagination-cursor.js";
import { NotFoundError } from "../../errors/app.error.js";

vi.mock("./activity.repository.js", () => ({
  activityRepository: {
    create: vi.fn(),
    findPage: vi.fn(),
    findDocumentSnapshot: vi.fn(),
    findFolderSnapshot: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: { findMembership: vi.fn() },
}));

const mockRepo = vi.mocked(activityRepository);
const mockMembership = vi.mocked(membershipRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000020";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000030";
const FOLDER_ID = "00000000-0000-4000-8000-000000000040";
const CREATED_AT = new Date("2026-12-17T09:00:00.000Z");

const RECORD = {
  id: "00000000-0000-4000-8000-000000000050",
  type: "MEMBER_ROLE_CHANGED" as const,
  createdAt: CREATED_AT,
  documentId: null,
  folderId: null,
  data: { role: "EDITOR", previousRole: "VIEWER" },
  actor: { id: USER_ID, name: "Owner" },
  subjectUser: { id: OTHER_ID, name: "Member" },
};

beforeEach(() => {
  vi.resetAllMocks();
  mockRepo.create.mockResolvedValue(undefined);
  mockRepo.findDocumentSnapshot.mockResolvedValue({ name: "Live doc name", folderId: null });
  mockRepo.findFolderSnapshot.mockResolvedValue({ name: "Live folder name", parentFolderId: null });
});

describe("ActivityService.record", () => {
  it("fills documentName and folderName from the live rows when missing", async () => {
    await activityService.record({
      workspaceId: WORKSPACE_ID,
      actorId: USER_ID,
      type: "COMMENT_ADDED",
      documentId: DOCUMENT_ID,
      folderId: FOLDER_ID,
      data: { commentId: "c-1" },
    });

    expect(mockRepo.findDocumentSnapshot).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID);
    expect(mockRepo.findFolderSnapshot).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(mockRepo.create).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      actorId: USER_ID,
      type: "COMMENT_ADDED",
      documentId: DOCUMENT_ID,
      folderId: FOLDER_ID,
      data: { commentId: "c-1", documentName: "Live doc name", folderName: "Live folder name" },
    });
  });

  it("keeps names the caller already captured and does not look them up", async () => {
    await activityService.record({
      workspaceId: WORKSPACE_ID,
      actorId: USER_ID,
      type: "DOCUMENT_RENAMED",
      documentId: DOCUMENT_ID,
      data: { documentName: "New", oldName: "Old", newName: "New" },
    });

    expect(mockRepo.findDocumentSnapshot).not.toHaveBeenCalled();
    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { documentName: "New", oldName: "Old", newName: "New" } }),
    );
  });

  it("stores events about deleted items (no foreign keys) without any lookup", async () => {
    await activityService.record({
      workspaceId: WORKSPACE_ID,
      actorId: USER_ID,
      type: "DOCUMENT_DELETED",
      data: { documentId: DOCUMENT_ID, documentName: "Gone" },
    });

    expect(mockRepo.findDocumentSnapshot).not.toHaveBeenCalled();
    expect(mockRepo.create).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      actorId: USER_ID,
      type: "DOCUMENT_DELETED",
      data: { documentId: DOCUMENT_ID, documentName: "Gone" },
    });
  });
});

describe("ActivityService.listActivity", () => {
  it("checks membership, then returns a page with an encoded next cursor", async () => {
    mockMembership.findMembership.mockResolvedValue({ role: "VIEWER" } as never);
    mockRepo.findPage.mockResolvedValue({
      items: [RECORD],
      hasMore: true,
      nextCursor: { createdAt: CREATED_AT, id: RECORD.id },
    });

    const result = await activityService.listActivity(WORKSPACE_ID, USER_ID, { limit: 1, cursor: undefined });

    expect(mockMembership.findMembership).toHaveBeenCalledWith(WORKSPACE_ID, USER_ID);
    expect(mockRepo.findPage).toHaveBeenCalledWith(WORKSPACE_ID, 1, null);
    expect(result).toEqual({
      items: [
        {
          id: RECORD.id,
          type: "MEMBER_ROLE_CHANGED",
          createdAt: CREATED_AT,
          actor: { id: USER_ID, name: "Owner" },
          subjectUser: { id: OTHER_ID, name: "Member" },
          documentId: null,
          folderId: null,
          data: { role: "EDITOR", previousRole: "VIEWER" },
        },
      ],
      nextCursor: encodeTimestampIdCursor({ createdAt: CREATED_AT, id: RECORD.id }),
      hasMore: true,
    });
  });

  it("decodes the cursor and passes it to the repository", async () => {
    mockMembership.findMembership.mockResolvedValue({ role: "EDITOR" } as never);
    mockRepo.findPage.mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
    const cursor = encodeTimestampIdCursor({ createdAt: CREATED_AT, id: RECORD.id });

    const result = await activityService.listActivity(WORKSPACE_ID, USER_ID, { limit: 20, cursor });

    expect(mockRepo.findPage).toHaveBeenCalledWith(WORKSPACE_ID, 20, {
      createdAt: CREATED_AT,
      id: RECORD.id,
    });
    expect(result).toEqual({ items: [], nextCursor: null, hasMore: false });
  });

  it("shows a deleted actor as null", async () => {
    mockMembership.findMembership.mockResolvedValue({ role: "VIEWER" } as never);
    mockRepo.findPage.mockResolvedValue({
      items: [{ ...RECORD, actor: null }],
      hasMore: false,
      nextCursor: null,
    });

    const result = await activityService.listActivity(WORKSPACE_ID, USER_ID, { limit: 20, cursor: undefined });

    expect(result.items[0].actor).toBeNull();
  });

  it("returns 404 Workspace not found to a non-member without reading the feed", async () => {
    mockMembership.findMembership.mockResolvedValue(null);

    const error = await activityService
      .listActivity(WORKSPACE_ID, USER_ID, { limit: 20, cursor: undefined })
      .catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.message).toBe("Workspace not found");
    expect(mockRepo.findPage).not.toHaveBeenCalled();
  });
});
