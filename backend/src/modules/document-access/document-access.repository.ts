import { prisma } from "../../lib/prisma.js";
import type {
  Prisma,
  DocumentAccess,
  DocumentRole,
} from "../../generated/prisma/client.js";
import { ConflictError } from "../../errors/app.error.js";

export class DocumentAccessRepository {
  /**
   * Finds a specific user's explicit document-access override using the
   * composite unique constraint (documentId_userId).
   */
  async findByDocumentAndUser(
    documentId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<DocumentAccess | null> {
    return client.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId,
        },
      },
    });
  }

  /**
   * Finds all explicit document-access overrides for a specific document.
   * Leverages the leading column of the composite index (documentId, userId).
   */
  async findByDocumentId(
    documentId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<DocumentAccess[]> {
    return client.documentAccess.findMany({
      where: {
        documentId,
      },
    });
  }

  /**
   * Finds one user's explicit overrides across a set of documents in a single query.
   * Used for bulk capability checks (e.g. folder deletion), where one statement gives
   * one consistent snapshot of the user's overrides.
   */
  async findByUserAndDocumentIds(
    userId: string,
    documentIds: string[],
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Pick<DocumentAccess, "documentId" | "role">[]> {
    if (documentIds.length === 0) {
      return [];
    }

    return client.documentAccess.findMany({
      where: {
        userId,
        documentId: { in: documentIds },
      },
      select: { documentId: true, role: true },
    });
  }

  /**
   * Creates an explicit document-access override.
   *
   * MAINT-05: `sharedById` (the user who shared; `null` when none is recorded) and the database
   * client are separate, explicitly typed parameters, replacing an overloaded argument that was
   * told apart at runtime.
   */
  async createAccess(
    documentId: string,
    userId: string,
    role: DocumentRole,
    sharedById: string | null,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<DocumentAccess> {
    return client.documentAccess.create({
      data: {
        documentId,
        userId,
        role,
        sharedById,
      },
    });
  }

  /**
   * Updates an explicit document-access override with optimistic concurrency lock.
   * Records `lastModifiedById` (the actor making this change). Never writes `sharedById`
   * (the original sharer) or `createdAt`; `updatedAt` is maintained by Prisma.
   */
  async updateAccess(
    documentId: string,
    userId: string,
    role: DocumentRole,
    expectedCurrentRole: DocumentRole,
    lastModifiedById: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<DocumentAccess> {
    const result = await client.documentAccess.updateMany({
      where: {
        documentId,
        userId,
        role: expectedCurrentRole,
      },
      data: {
        role,
        lastModifiedById,
      },
    });

    if (result.count === 0) {
      throw new ConflictError(
        "Document access override update failed: The override was modified or removed concurrently.",
      );
    }

    const updated = await client.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId,
        },
      },
    });

    if (!updated) {
      throw new ConflictError(
        "Document access override update failed: Record not found after update.",
      );
    }

    return updated;
  }

  /**
   * Deletes a user's explicit document-access override with concurrency protection.
   * Returns the deleted record with its role if found and deleted, or null if absent.
   * Throws ConflictError if the record was modified or removed concurrently.
   */
  async deleteAccess(
    documentId: string,
    userId: string,
    expectedCurrentRole: DocumentRole,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<DocumentAccess | null> {
    const existing = await client.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId,
          userId,
        },
      },
    });

    if (!existing) {
      return null;
    }

    if (existing.role !== expectedCurrentRole) {
      throw new ConflictError(
        "Document access override deletion failed: The override was modified concurrently.",
      );
    }

    const result = await client.documentAccess.deleteMany({
      where: {
        id: existing.id,
        documentId,
        userId,
        role: expectedCurrentRole,
      },
    });

    if (result.count === 0) {
      throw new ConflictError(
        "Document access override deletion failed: The override was modified or removed concurrently.",
      );
    }

    return existing;
  }

  /**
   * Deletes all explicit document-access overrides for a specific user across all documents
   * belonging to the specified workspace.
   * Scoped via relation filter { document: { workspaceId } }.
   * Returns the count of deleted override records.
   */
  async deleteByUserAndWorkspace(
    workspaceId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    const result = await client.documentAccess.deleteMany({
      where: {
        userId,
        document: {
          workspaceId,
        },
      },
    });
    return result.count;
  }
}

export const documentAccessRepository = new DocumentAccessRepository();
