import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentAccessRepository } from "./document-access.repository.js";
import { DocumentRole } from "../../generated/prisma/client.js";
import { ConflictError } from "../../errors/app.error.js";

describe("DocumentAccessRepository", () => {
  let repository: DocumentAccessRepository;
  let mockClient: any;

  beforeEach(() => {
    vi.resetAllMocks();
    mockClient = {
      documentAccess: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        updateMany: vi.fn(),
        deleteMany: vi.fn(),
      },
    };
    repository = new DocumentAccessRepository();
  });

  describe("findByDocumentAndUser()", () => {
    it("queries by the composite documentId_userId key", async () => {
      const record = { id: "access-1", documentId: "doc-1", userId: "user-1", role: DocumentRole.VIEWER };
      mockClient.documentAccess.findUnique.mockResolvedValue(record);

      await expect(
        repository.findByDocumentAndUser("doc-1", "user-1", mockClient),
      ).resolves.toEqual(record);

      expect(mockClient.documentAccess.findUnique).toHaveBeenCalledWith({
        where: { documentId_userId: { documentId: "doc-1", userId: "user-1" } },
      });
    });

    it("returns null when no override exists", async () => {
      mockClient.documentAccess.findUnique.mockResolvedValue(null);
      await expect(
        repository.findByDocumentAndUser("doc-1", "user-1", mockClient),
      ).resolves.toBeNull();
    });
  });

  describe("findByDocumentId()", () => {
    it("returns all overrides filtered by documentId", async () => {
      const records = [
        { id: "a1", documentId: "doc-1", userId: "user-1", role: DocumentRole.VIEWER },
        { id: "a2", documentId: "doc-1", userId: "user-2", role: DocumentRole.EDITOR },
      ];
      mockClient.documentAccess.findMany.mockResolvedValue(records);

      await expect(repository.findByDocumentId("doc-1", mockClient)).resolves.toEqual(records);
      expect(mockClient.documentAccess.findMany).toHaveBeenCalledWith({
        where: { documentId: "doc-1" },
      });
    });
  });

  describe("createAccess()", () => {
    it("creates an override with no sharer recorded when sharedById is null", async () => {
      const record = {
        id: "a1",
        documentId: "doc-1",
        userId: "user-1",
        role: DocumentRole.COMMENTER,
        sharedById: null,
      };
      mockClient.documentAccess.create.mockResolvedValue(record);

      await expect(
        repository.createAccess("doc-1", "user-1", DocumentRole.COMMENTER, null, mockClient),
      ).resolves.toEqual(record);

      expect(mockClient.documentAccess.create).toHaveBeenCalledWith({
        data: {
          documentId: "doc-1",
          userId: "user-1",
          role: DocumentRole.COMMENTER,
          sharedById: null,
        },
      });
    });

    it("uses the client passed as the fifth argument (MAINT-05: no runtime type inspection)", async () => {
      const otherClient = { documentAccess: { create: vi.fn().mockResolvedValue({ id: "a2" }) } };

      await repository.createAccess(
        "doc-1",
        "user-1",
        DocumentRole.VIEWER,
        "actor-1",
        otherClient as unknown as typeof mockClient,
      );

      expect(otherClient.documentAccess.create).toHaveBeenCalledTimes(1);
      expect(mockClient.documentAccess.create).not.toHaveBeenCalled();
    });

    it("creates an override recording sharedById when supplied", async () => {
      const record = {
        id: "a1",
        documentId: "doc-1",
        userId: "user-1",
        role: DocumentRole.COMMENTER,
        sharedById: "actor-1",
      };
      mockClient.documentAccess.create.mockResolvedValue(record);

      await expect(
        repository.createAccess("doc-1", "user-1", DocumentRole.COMMENTER, "actor-1", mockClient),
      ).resolves.toEqual(record);

      expect(mockClient.documentAccess.create).toHaveBeenCalledWith({
        data: {
          documentId: "doc-1",
          userId: "user-1",
          role: DocumentRole.COMMENTER,
          sharedById: "actor-1",
        },
      });
    });
  });

  describe("updateAccess()", () => {
    it("updates role, records the modifier and returns the updated record when expectedCurrentRole matches", async () => {
      mockClient.documentAccess.updateMany.mockResolvedValue({ count: 1 });
      const updatedRecord = {
        id: "access-1",
        documentId: "doc-1",
        userId: "user-1",
        role: DocumentRole.EDITOR,
        sharedById: "original-sharer",
        lastModifiedById: "actor-1",
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockClient.documentAccess.findUnique.mockResolvedValue(updatedRecord);

      const result = await repository.updateAccess(
        "doc-1", "user-1", DocumentRole.EDITOR, DocumentRole.VIEWER, "actor-1", mockClient,
      );

      expect(mockClient.documentAccess.updateMany).toHaveBeenCalledWith({
        where: { documentId: "doc-1", userId: "user-1", role: DocumentRole.VIEWER },
        data: { role: DocumentRole.EDITOR, lastModifiedById: "actor-1" },
      });
      expect(mockClient.documentAccess.findUnique).toHaveBeenCalledWith({
        where: { documentId_userId: { documentId: "doc-1", userId: "user-1" } },
      });
      expect(result).toEqual(updatedRecord);
    });

    it("never writes sharedById or createdAt in the update payload", async () => {
      mockClient.documentAccess.updateMany.mockResolvedValue({ count: 1 });
      mockClient.documentAccess.findUnique.mockResolvedValue({ id: "access-1" });

      await repository.updateAccess(
        "doc-1", "user-1", DocumentRole.COMMENTER, DocumentRole.EDITOR, "actor-2", mockClient,
      );

      const { data } = mockClient.documentAccess.updateMany.mock.calls[0][0];
      expect(Object.keys(data).sort()).toEqual(["lastModifiedById", "role"]);
      expect(data).not.toHaveProperty("sharedById");
      expect(data).not.toHaveProperty("createdAt");
    });

    it("throws ConflictError when updateMany affects 0 rows", async () => {
      mockClient.documentAccess.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        repository.updateAccess("doc-1", "user-1", DocumentRole.EDITOR, DocumentRole.VIEWER, "actor-1", mockClient),
      ).rejects.toThrow(ConflictError);

      expect(mockClient.documentAccess.findUnique).not.toHaveBeenCalled();
    });

    it("throws ConflictError if the record is missing after updateMany reports success", async () => {
      mockClient.documentAccess.updateMany.mockResolvedValue({ count: 1 });
      mockClient.documentAccess.findUnique.mockResolvedValue(null);

      await expect(
        repository.updateAccess("doc-1", "user-1", DocumentRole.EDITOR, DocumentRole.VIEWER, "actor-1", mockClient),
      ).rejects.toThrow("Record not found after update");

      expect(mockClient.documentAccess.findUnique).toHaveBeenCalledOnce();
    });
  });

  describe("deleteAccess()", () => {
    it("returns null when override record does not exist", async () => {
      mockClient.documentAccess.findUnique.mockResolvedValue(null);

      const result = await repository.deleteAccess("doc-1", "user-1", DocumentRole.VIEWER, mockClient);

      expect(result).toBeNull();
      expect(mockClient.documentAccess.deleteMany).not.toHaveBeenCalled();
    });

    it("deletes and returns the record when role matches", async () => {
      const existing = {
        id: "access-1",
        documentId: "doc-1",
        userId: "user-1",
        role: DocumentRole.VIEWER,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockClient.documentAccess.findUnique.mockResolvedValue(existing);
      mockClient.documentAccess.deleteMany.mockResolvedValue({ count: 1 });

      const result = await repository.deleteAccess("doc-1", "user-1", DocumentRole.VIEWER, mockClient);

      expect(mockClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: {
          id: "access-1",
          documentId: "doc-1",
          userId: "user-1",
          role: DocumentRole.VIEWER,
        },
      });
      expect(result).toEqual(existing);
    });

    it("throws ConflictError if the observed role differs from expectedCurrentRole", async () => {
      mockClient.documentAccess.findUnique.mockResolvedValue({
        id: "access-1", documentId: "doc-1", userId: "user-1", role: DocumentRole.EDITOR,
      });

      await expect(
        repository.deleteAccess("doc-1", "user-1", DocumentRole.VIEWER, mockClient),
      ).rejects.toThrow(ConflictError);

      expect(mockClient.documentAccess.deleteMany).not.toHaveBeenCalled();
    });

    it("throws ConflictError if deleteMany affects 0 rows", async () => {
      mockClient.documentAccess.findUnique.mockResolvedValue({
        id: "access-1", documentId: "doc-1", userId: "user-1", role: DocumentRole.VIEWER,
      });
      mockClient.documentAccess.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        repository.deleteAccess("doc-1", "user-1", DocumentRole.VIEWER, mockClient),
      ).rejects.toThrow(ConflictError);
    });

    it("forwards the supplied transaction client to all database calls and includes id: existing.id", async () => {
      const txClient = {
        documentAccess: {
          findUnique: vi.fn().mockResolvedValue({
            id: "access-1", documentId: "doc-1", userId: "user-1", role: DocumentRole.VIEWER,
          }),
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };

      await repository.deleteAccess("doc-1", "user-1", DocumentRole.VIEWER, txClient as any);

      expect(txClient.documentAccess.findUnique).toHaveBeenCalledWith({
        where: { documentId_userId: { documentId: "doc-1", userId: "user-1" } },
      });
      expect(txClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: {
          id: "access-1",
          documentId: "doc-1",
          userId: "user-1",
          role: DocumentRole.VIEWER,
        },
      });
      expect(mockClient.documentAccess.findUnique).not.toHaveBeenCalled();
      expect(mockClient.documentAccess.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe("deleteByUserAndWorkspace()", () => {
    const WORKSPACE_ID = "ws-100";
    const USER_ID = "user-200";

    it("deletes matching overrides and returns the deleted count", async () => {
      mockClient.documentAccess.deleteMany.mockResolvedValueOnce({ count: 4 });

      const count = await repository.deleteByUserAndWorkspace(WORKSPACE_ID, USER_ID, mockClient);

      expect(count).toBe(4);
      expect(mockClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER_ID, document: { workspaceId: WORKSPACE_ID } },
      });
    });

    it("scopes cleanup to the requested workspace", async () => {
      mockClient.documentAccess.deleteMany.mockResolvedValueOnce({ count: 1 });

      await repository.deleteByUserAndWorkspace("target-workspace-id", USER_ID, mockClient);

      expect(mockClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER_ID, document: { workspaceId: "target-workspace-id" } },
      });
    });

    it("scopes cleanup to the requested user", async () => {
      mockClient.documentAccess.deleteMany.mockResolvedValueOnce({ count: 2 });

      await repository.deleteByUserAndWorkspace(WORKSPACE_ID, "departing-user-id", mockClient);

      expect(mockClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: { userId: "departing-user-id", document: { workspaceId: WORKSPACE_ID } },
      });
    });

    it("forwards the transaction client if provided", async () => {
      const txClient = {
        documentAccess: {
          deleteMany: vi.fn().mockResolvedValueOnce({ count: 5 }),
        },
      };

      const count = await repository.deleteByUserAndWorkspace(WORKSPACE_ID, USER_ID, txClient as any);

      expect(count).toBe(5);
      expect(txClient.documentAccess.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER_ID, document: { workspaceId: WORKSPACE_ID } },
      });
      expect(mockClient.documentAccess.deleteMany).not.toHaveBeenCalled();
    });

    it("returns zero when no matching overrides exist", async () => {
      mockClient.documentAccess.deleteMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        repository.deleteByUserAndWorkspace(WORKSPACE_ID, USER_ID, mockClient),
      ).resolves.toBe(0);
    });
  });
});
